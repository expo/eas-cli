---
'@expo/build-tools': patch
---

Handle Android `am start -W` multi-attempt (`-R`) exit-0 launch failures and prefer terminal `Error type 3` activity-class diagnostics over echoed intent lines in `eas/launch_application`.
