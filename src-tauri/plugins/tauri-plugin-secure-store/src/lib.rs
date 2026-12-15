//! Small secrets in the operating system's secure store.
//!
//! - Windows: Credential Manager (via `keyring`), service "TabsVault".
//! - Android: an AES-256-GCM key kept in the Android Keystore (it never leaves it) encrypts
//!   the value, which is stored in the app's private preferences (`SecureStorePlugin.kt`).
//!
//! Nothing here is callable from the web view: the app's own Rust commands use
//! `app.secure_store()` and never return a secret to JavaScript.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

#[cfg(not(target_os = "android"))]
const SERVICE: &str = "TabsVault";

pub struct SecureStore<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: tauri::plugin::PluginHandle<R>,
    #[cfg(not(target_os = "android"))]
    _r: std::marker::PhantomData<fn() -> R>,
}

#[cfg(target_os = "android")]
#[derive(serde::Serialize)]
struct KeyArgs<'a> {
    key: &'a str,
}

#[cfg(target_os = "android")]
#[derive(serde::Serialize)]
struct SetArgs<'a> {
    key: &'a str,
    value: &'a str,
}

#[cfg(target_os = "android")]
#[derive(serde::Deserialize)]
struct GetResponse {
    #[serde(default)]
    value: Option<String>,
}

impl<R: Runtime> SecureStore<R> {
    /// The stored value, or None when there is none (or it can no longer be decrypted).
    pub fn get(&self, key: &str) -> Result<Option<String>, String> {
        #[cfg(target_os = "android")]
        {
            self.handle
                .run_mobile_plugin::<GetResponse>("get", KeyArgs { key })
                .map(|r| r.value.filter(|v| !v.is_empty()))
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let entry = keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())?;
            match entry.get_password() {
                Ok(v) => Ok(Some(v).filter(|v| !v.is_empty())),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(e) => Err(e.to_string()),
            }
        }
    }

    pub fn set(&self, key: &str, value: &str) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            self.handle
                .run_mobile_plugin::<serde_json::Value>("set", SetArgs { key, value })
                .map(|_| ())
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            keyring::Entry::new(SERVICE, key)
                .and_then(|e| e.set_password(value))
                .map_err(|e| e.to_string())
        }
    }

    pub fn delete(&self, key: &str) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            self.handle
                .run_mobile_plugin::<serde_json::Value>("delete", KeyArgs { key })
                .map(|_| ())
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let entry = keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())?;
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(e) => Err(e.to_string()),
            }
        }
    }
}

pub trait SecureStoreExt<R: Runtime> {
    fn secure_store(&self) -> &SecureStore<R>;
}

impl<R: Runtime, T: Manager<R>> SecureStoreExt<R> for T {
    fn secure_store(&self) -> &SecureStore<R> {
        self.state::<SecureStore<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("secure-store")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let store = SecureStore {
                handle: api.register_android_plugin("com.rmaceda.securestore", "SecureStorePlugin")?,
            };
            #[cfg(not(target_os = "android"))]
            let store = {
                let _ = api;
                SecureStore::<R> { _r: std::marker::PhantomData }
            };
            app.manage(store);
            Ok(())
        })
        .build()
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::SERVICE;

    /// Round trip through the real OS store (Windows Credential Manager), with a throwaway entry.
    #[test]
    fn os_store_round_trip() {
        let e = keyring::Entry::new(SERVICE, "selftest_entry").unwrap();
        e.set_password("sk-ant-test-value").unwrap();
        assert_eq!(e.get_password().unwrap(), "sk-ant-test-value");
        e.delete_credential().unwrap();
        assert!(matches!(e.get_password(), Err(keyring::Error::NoEntry)));
    }
}
