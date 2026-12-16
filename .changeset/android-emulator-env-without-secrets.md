---
'@expo/build-tools': patch
---

Stop giving the job's environment secrets to the Android Emulator process. A crash dump of the emulator holds its environment.
