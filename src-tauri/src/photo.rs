//! Photo → tab: sends a photo of a written tab to Claude (Anthropic Messages API) and returns
//! its structured reading. The API key lives in the OS secure store and is read here only:
//! it is never returned to the web view, logged, or put in backups.

use std::{sync::Arc, time::Duration};

use futures_util::StreamExt;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_secure_store::SecureStoreExt;

const KEY_NAME: &str = "anthropic_api_key";
const API_URL: &str = "https://api.anthropic.com/v1/messages";
const MODEL: &str = "claude-opus-5-5";

/// Failure kinds the UI turns into plain-language messages.
#[derive(Serialize)]
pub struct PhotoError {
    kind: &'static str,
    message: String,
}

fn err(kind: &'static str, message: impl Into<String>) -> PhotoError {
    PhotoError { kind, message: message.into() }
}

#[tauri::command]
pub fn photo_key_status<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    Ok(app.secure_store().get(KEY_NAME)?.is_some())
}

#[tauri::command]
pub fn photo_key_set<R: Runtime>(app: AppHandle<R>, key: String) -> Result<(), String> {
    let key = key.trim();
    if !key.starts_with("sk-ant-") || key.len() < 20 || key.chars().any(char::is_whitespace) {
        return Err("That does not look like an Anthropic API key (it starts with sk-ant-).".into());
    }
    app.secure_store().set(KEY_NAME, key)
}

#[tauri::command]
pub fn photo_key_clear<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    app.secure_store().delete(KEY_NAME)
}

fn http_client() -> Result<reqwest::Client, PhotoError> {
    // rustls with the ring provider and the Mozilla root certificates: the same on Windows and
    // Android (no OpenSSL, no platform verifier setup).
    let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
    // ring has no post-quantum key exchange (hence "deprecated"); aws-lc-rs does, but is hard
    // to cross-compile for Android. Classic TLS 1.3 is fine here.
    #[allow(deprecated)]
    let mut tls = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .map_err(|e| err("network", e.to_string()))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    tls.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    reqwest::Client::builder()
        .tls_backend_preconfigured(tls)
        .connect_timeout(Duration::from_secs(20))
        // between streamed chunks; the model may think for a while before writing
        .read_timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| err("network", e.to_string()))
}

fn map_status(status: u16, body: &str) -> PhotoError {
    let api_type = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["error"]["type"].as_str().map(str::to_owned))
        .unwrap_or_default();
    let api_msg = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_owned))
        .unwrap_or_else(|| format!("HTTP {status}"));
    match (status, api_type.as_str()) {
        (401, _) | (_, "authentication_error") => err("bad_key", api_msg),
        (402, _) | (_, "billing_error") => err("billing", api_msg),
        (403, _) | (_, "permission_error") => err("permission", api_msg),
        (413, _) | (_, "request_too_large") => err("too_large", api_msg),
        (429, _) | (_, "rate_limit_error") => err("rate_limit", api_msg),
        (529, _) | (_, "overloaded_error") => err("overloaded", api_msg),
        (s, _) if s >= 500 => err("server", api_msg),
        _ => err("request", api_msg),
    }
}

/// Reads the photo. `image` is base64 (no data: prefix), `context` describes the player's
/// usual setup. Emits `photo-progress` (characters received) while Claude writes.
/// Returns the JSON text that matches `schema` in `request_body`.
#[tauri::command]
pub async fn photo_read_tab<R: Runtime>(
    app: AppHandle<R>,
    image: String,
    media_type: String,
    context: String,
    system: String,
    schema: Value,
) -> Result<String, PhotoError> {
    let key = app
        .secure_store()
        .get(KEY_NAME)
        .map_err(|e| err("store", e))?
        .ok_or_else(|| err("no_key", "No Anthropic API key is set on this device."))?;
    if !matches!(media_type.as_str(), "image/jpeg" | "image/png" | "image/webp") {
        return Err(err("request", format!("Unsupported image type {media_type}")));
    }

    let body = json!({
        "model": MODEL,
        "max_tokens": 32000,
        "stream": true,
        "system": system,
        "output_config": {
            "effort": "high",
            "format": { "type": "json_schema", "schema": schema }
        },
        // A safety decline is retried on another model inside the same call.
        "fallbacks": "default",
        "messages": [{
            "role": "user",
            "content": [
                { "type": "image", "source": { "type": "base64", "media_type": media_type, "data": image } },
                { "type": "text", "text": context }
            ]
        }]
    });

    send(&key, &body, |chars| {
        let _ = app.emit("photo-progress", chars);
    })
    .await
}

/// Sends a Messages API request with `stream: true` and returns the answer's text.
/// `on_progress` gets the number of characters received so far.
async fn send(key: &str, body: &Value, on_progress: impl Fn(usize)) -> Result<String, PhotoError> {
    let client = http_client()?;
    let resp = client
        .post(API_URL)
        .header("x-api-key", key)
        .header("anthropic-version", "2026-10-21")
        .header("anthropic-beta", "server-side-fallback-2026-07-01")
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| err("network", e.to_string()))?;

    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        let text = resp.text().await.unwrap_or_default();
        return Err(map_status(status, &text));
    }

    // Server-sent events: collect the text of the answer.
    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut text = String::new();
    let mut stop_reason = String::new();
    let mut last_emit = 0usize;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| err("network", e.to_string()))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(pos) = buf.find('\n') {
            let line = buf[..pos].trim_end_matches('\r').to_owned();
            buf.drain(..=pos);
            let Some(data) = line.strip_prefix("data:") else { continue };
            let Ok(ev) = serde_json::from_str::<Value>(data.trim()) else { continue };
            match ev["type"].as_str() {
                Some("content_block_start") => {
                    // After a fallback the next model starts the answer again.
                    if ev["content_block"]["type"] == "fallback" {
                        text.clear();
                    }
                }
                Some("content_block_delta") => {
                    if ev["delta"]["type"] == "text_delta" {
                        if let Some(t) = ev["delta"]["text"].as_str() {
                            text.push_str(t);
                        }
                        if text.len() - last_emit >= 200 {
                            last_emit = text.len();
                            on_progress(text.len());
                        }
                    }
                }
                Some("message_delta") => {
                    if let Some(r) = ev["delta"]["stop_reason"].as_str() {
                        stop_reason = r.to_owned();
                    }
                }
                Some("error") => {
                    let kind = ev["error"]["type"].as_str().unwrap_or("");
                    let msg = ev["error"]["message"].as_str().unwrap_or("API error").to_owned();
                    return Err(match kind {
                        "overloaded_error" => err("overloaded", msg),
                        "rate_limit_error" => err("rate_limit", msg),
                        _ => err("server", msg),
                    });
                }
                _ => {}
            }
        }
    }

    match stop_reason.as_str() {
        "refusal" => Err(err("refusal", "Claude declined to read this image.")),
        "max_tokens" => Err(err("truncated", "The page is too long to read in one go.")),
        _ if text.trim().is_empty() => Err(err("empty", "No answer came back.")),
        _ => Ok(text),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Real HTTPS call with a made-up key: free, and proves TLS, headers and error mapping.
    /// Run with `cargo test -- --ignored` (needs the internet).
    #[test]
    #[ignore]
    fn fake_key_is_rejected_as_bad_key() {
        let body = json!({
            "model": MODEL, "max_tokens": 16, "stream": true,
            "messages": [{ "role": "user", "content": "hi" }]
        });
        let r = tauri::async_runtime::block_on(send("sk-ant-api03-not-a-real-key-000000000000", &body, |_| {}));
        let e = r.err().expect("a fake key must fail");
        assert_eq!(e.kind, "bad_key", "got {}: {}", e.kind, e.message);
    }

    #[test]
    fn status_mapping() {
        assert_eq!(map_status(401, "").kind, "bad_key");
        assert_eq!(map_status(400, r#"{"error":{"type":"billing_error","message":"x"}}"#).kind, "billing");
        assert_eq!(map_status(429, "").kind, "rate_limit");
        assert_eq!(map_status(529, "").kind, "overloaded");
        assert_eq!(map_status(413, "").kind, "too_large");
        assert_eq!(map_status(400, r#"{"error":{"type":"invalid_request_error","message":"bad"}}"#).message, "bad");
    }
}
