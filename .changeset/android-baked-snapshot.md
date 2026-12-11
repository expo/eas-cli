---
'@expo/build-tools': patch
---

Start the Android Emulator of a device session from the Quick Boot snapshot that the VM image ships (`/usr/local/share/eas-build/android-device-snapshot.json`), when the session requests exactly the AVD, launch environment, emulator arguments, emulator build, and hardware of that snapshot. The worker tries the snapshot once, under one 90 s deadline. When the snapshot does not match, the restore fails, or `EAS_ANDROID_EMULATOR_FORCE_COLD_BOOT` is `1` or `true`, the session installs the system image, creates the AVD, and cold boots as before. EAS Build and Workflows jobs always cold boot, also when their env sets a session ID. When the worker looks for the serial of a new Android Emulator, it now skips a listed emulator that does not answer, such as one that has just exited.
