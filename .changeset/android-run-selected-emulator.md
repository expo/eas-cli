---
'eas-cli': patch
---

`eas build:run` on Android waits for the emulator it opened, not another emulator that is already running, and installs an APK from a URL that does not end in `.apk`, such as a signed or redirecting link.
