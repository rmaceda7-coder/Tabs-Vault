---
name: build-installers
description: Build TabsVault's Windows installers (MSI + NSIS setup) and Android APKs (phone arm64 and emulator x86_64), then collect them in builds/. Use whenever the user needs new installers to test, or before a checkpoint.
---

# Build installers

Run in **PowerShell** from the repo root. Rust and the Android variables aren't on PATH by default:

```powershell
Set-Location D:\Dev\Projects\TabsVault
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\30.0.16248370"

# 0. Make sure nothing holds port 5317 (tauri dev / leftover vite)
$c = Get-NetTCPConnection -LocalPort 5317 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($c) { Stop-Process -Id $c.OwningProcess -Force }

# 1. Tests and type-check first
npm test
npm run build

# 2. Windows (≈2–3 min the first time)
npx tauri build 2>&1 | Select-String -Pattern "^error|Finished 2 bundles"

# 3. Android for phones (≈3–5 min)
npx tauri android build --debug --apk --target aarch64 2>&1 | Select-String -Pattern "BUILD FAILED|Finished 1 APK|^error"

# 4. Collect for the user (builds/ is git-ignored)
New-Item -ItemType Directory -Force builds | Out-Null
Copy-Item src-tauri\target\release\bundle\nsis\TabsVault_*_x64-setup.exe, src-tauri\target\release\bundle\msi\TabsVault_*_x64_en-US.msi builds\ -Force
Copy-Item src-tauri\gen\android\app\build\outputs\apk\universal\debug\app-universal-debug.apk builds\TabsVault_<version>_android-arm64-debug.apk -Force
Get-ChildItem builds | Select-Object Name, LastWriteTime
```

For the **emulator**, build `--target x86_64` instead (the output path is the same, so build the phone APK last).

## Notes
- Kotlin "could not close incremental caches" warnings are harmless; `kotlin.incremental=false` is already set.
- If Gradle says `Missing script: "tauri"`, the `tauri` npm script was removed. Restore it (`"tauri": "tauri"`).
- Debug APK ≈ 145 MB. Release signing is Step 9 (agent `native-release-engineer`).
- Tell the user: Windows SmartScreen will warn (unsigned): **More info → Run anyway**. On Android, allow "Install unknown apps".
- Verify after building: launch `src-tauri\target\release\tabsvault.exe` and check `%APPDATA%\com.rmaceda.tabsvault\vault`; install the APK on the emulator (skill `android-emulator-test`).
