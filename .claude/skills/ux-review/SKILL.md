---
name: ux-review
description: Review and improve a TabsVault screen's usability and look on desktop and phone. Covers screenshots at desktop and phone sizes (browser and Android emulator), a checklist for discoverability, touch, layout, contrast and wording, the brand rules (metal, dark, aggressive), regenerating app icons from the logo SVG, and documenting the result. Use for any UI/UX change, a new screen, or when the user finds something hard to use.
---

# UX review

## 1. See it as the user does
- **Desktop:** browser at 1280×800 (skill `browser-e2e`), screenshot each state: empty, typical, crowded (a long song, many tracks).
- **Phone:** Android emulator 1080×2400 (skill `android-emulator-test`), plus the browser at 412×915 for quick iterations: `page.setViewportSize({ width: 412, height: 915 })`.
- Walk through the task the user asked about step by step, as a player would, and note every moment of "where is it?" or "what does this do?".

## 2. Checklist
| Area | Check |
|---|---|
| Discoverability | Every action has a visible control; keys are listed in tooltips and in the user guide |
| Phone | Primary controls visible without sideways scrolling; touch targets ≥ 40 px; the tab stays in view while editing |
| Feedback | Every action shows a result (status line, highlight, sound); errors say what to do next |
| Wording | Player language, short, no developer terms; numbers with units (BPM, fret, bar) |
| Contrast | Text ≥ 4.5:1; state shown by label or shape, not colour alone |
| Consistency | Same control looks and works the same in every screen (buttons, toggles `.on`, dialogs `ask.*`) |
| Brand | Dark steel surfaces, orange → red accent, hard edges, the shield-and-bolt mark |

## 3. Brand assets
- Logo source: `src-tauri/app-icon.svg` (1024×1024, no text). Favicon: `public/favicon.svg`. Header mark: the `/favicon.svg` image in `.brand` (`src/App.tsx`).
- Regenerate the app icons after changing the logo:
  ```bash
  export PATH="/c/Users/Ramiro Maceda/.cargo/bin:$PATH"
  npx tauri icon src-tauri/app-icon.svg        # Windows .ico, Android mipmaps, iOS, PNGs
  ```
  Android adaptive icons are cropped to the central ~66 % (circle masks). After `tauri icon`, replace the
  foregrounds with the safe-zone version, and keep the background colour dark:
  ```bash
  O="$TEMP/fg"; npx tauri icon src-tauri/app-icon-android-foreground.svg -o "$O"
  for d in hdpi mdpi xhdpi xxhdpi xxxhdpi; do cp "$O/android/mipmap-$d/ic_launcher_foreground.png" src-tauri/gen/android/app/src/main/res/mipmap-$d/; done
  # src-tauri/gen/android/app/src/main/res/values/ic_launcher_background.xml → #0B0C10
  ```
  `app-icon-android-foreground.svg` is the logo scaled to 60 % on a transparent background. Regenerate it from
  `app-icon.svg` when the logo changes. Then rebuild the installers (skill `build-installers`). The Android
  launcher shows the icon after reinstalling the APK.
- Preview an icon: read `src-tauri/icons/128x128@2x.png` (and an Android `mipmap-xxxhdpi/ic_launcher.png`).

## 4. Finish
- Before/after screenshots for desktop and phone.
- `npm test` and `npm run build` pass.
- Update `docs/USER_GUIDE.md` (what the user sees), `docs/HANDOFF.md` (what changed and why) and the README when the brand or screens change.
