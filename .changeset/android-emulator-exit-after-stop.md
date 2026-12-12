---
'@expo/build-tools': patch
---

When an Android Emulator exits after its Simulator session was already stopped, end the job normally instead of with `EAS_ANDROID_EMULATOR_EXITED_UNEXPECTEDLY`.
