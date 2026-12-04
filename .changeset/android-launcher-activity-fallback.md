---
'@expo/build-tools': patch
---

Resolve the Android launcher activity with the package manager of the emulator after `eas/install_build` installs the app, instead of `aapt2 dump badging`, so a launcher that the app disabled is never launched. Skip launchers that `adb shell am start` cannot start (not exported, or protected by an `android:permission` that the shell does not hold), and prefer launchers that require no permission. Prefer `LEANBACK_LAUNCHER` on Android TV and `LAUNCHER` on other devices. Launcher resolution requires Android 7.0 (API level 24) or newer. `eas/launch_application` resolves the launcher the same way when `activity_name` is not set or empty, adds the `MAIN` action when it launches a launcher activity (also when `activity_name` comes from `eas/install_build`) and `launch_args` sets no action, data URI, MIME type, or category, and uses the last `--user` from `launch_args` for the launch and `open_url`.
