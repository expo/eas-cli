---
'@expo/build-tools': patch
---

End a Simulator session with a system error (tracking code `EAS_ANDROID_EMULATOR_EXITED_UNEXPECTEDLY`) when its Android Emulator exits without the worker stopping it, so the session ends as errored instead of stopped.
