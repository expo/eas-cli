---
'@expo/build-tools': patch
---

Start the Android Emulator of a default device run session (`medium_phone`) from the AVD and Quick Boot snapshot that the VM image ships, instead of creating a new AVD. If that AVD does not start, and for every other request, the worker creates a new AVD as before.
