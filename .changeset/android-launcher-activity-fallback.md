---
'@expo/build-tools': patch
---

Resolve the Android launcher activity with the package manager of the emulator after `eas/install_build` installs the app, instead of `aapt2 dump badging`, so a launcher that the app disabled is never launched. Prefer `LEANBACK_LAUNCHER` on Android TV and `LAUNCHER` on other devices. `eas/launch_application` resolves the launcher the same way when `activity_name` is not set, adds the `MAIN` action to launcher starts, and opens `open_url` for the `--user` from `launch_args`.
