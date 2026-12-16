---
'@expo/build-tools': patch
---

Reuse the baked Android AVD of the VM image for a default device run session (`medium_phone`) when the image has it, and let the emulator try its Quick Boot snapshot, instead of creating a new AVD. If the baked AVD does not start, the worker creates a new AVD from the installed system image package. Other requests create a new AVD as before.
