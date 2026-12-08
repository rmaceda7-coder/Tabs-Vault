---
name: android-emulator-test
description: Install and drive the TabsVault Android build on the local emulator. Covers start, install, launch, tap by coordinates, find elements, screenshots, pushing test files and inspecting the app's vault files. Use to verify anything platform-specific (storage, file pickers, permissions, audio, phone layout).
---

# Android emulator testing

Use **Bash** for adb (PowerShell `>` corrupts binary screenshots).

```bash
ADB="$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe"
EMU="$LOCALAPPDATA/Android/Sdk/emulator/emulator.exe"
S="<scratchpad dir>"   # screenshots go here, never into the repo
PKG=com.rmaceda.tabsvault.debug   # debug builds have the .debug suffix
```

Start (run in the background) and wait for boot:
```bash
"$EMU" -avd Medium_Phone_API_37.0 -no-snapshot-save -no-boot-anim > /dev/null 2>&1   # background
"$ADB" wait-for-device; until [ "$("$ADB" shell getprop sys.boot_completed | tr -d '\r')" = "1" ]; do sleep 3; done
```

Install and launch (build `--target x86_64` first; see `build-installers`):
```bash
"$ADB" install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
"$ADB" shell am force-stop $PKG
"$ADB" shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 7
```

Look and interact:
```bash
"$ADB" exec-out screencap -p > "$S/shot.png"          # then Read the PNG
"$ADB" shell input tap 540 917                         # screen is 1080x2400
"$ADB" shell input swipe 540 1800 540 900 300          # scroll down
"$ADB" shell input keyevent 4                          # back / close keyboard
"$ADB" shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
MSYS_NO_PATHCONV=1 "$ADB" exec-out cat /sdcard/ui.xml | grep -o 'text="Backup"[^>]*bounds="[^"]*"'
```
The WebView isn't always exposed in uiautomator; when nothing is found, take a screenshot and work out coordinates from it.

Files:
```bash
"$ADB" shell run-as $PKG find . -path "*vault*"                 # app vault
MSYS_NO_PATHCONV=1 "$ADB" push .test-audio/x.wav /sdcard/Download/x.wav
MSYS_NO_PATHCONV=1 "$ADB" shell ls -la /sdcard/Download/
MSYS_NO_PATHCONV=1 "$ADB" pull "/sdcard/Download/<file>" "$S/<file>"
"$ADB" logcat -d -t 300 | grep -iE "chromium|tauri" | tail
```

## Known behaviour
- System pickers can take ~8 s to appear on the emulator; wait before concluding "nothing happened".
- Downloads may list fresh files as "0 B" (stale media index). The app reads real content through `fs.readFile`.
- The emulator mic is **not silent** (~200 Hz tone around −39 dB).
- The first recording shows Android's microphone permission dialog ("While using the app" is at roughly 540,1232).
- Data survives `install -r`; `adb uninstall` wipes it (use this to test restore from backup).
