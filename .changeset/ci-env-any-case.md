---
'eas-cli': patch
---

Stop exiting with `GetEnv.NoBoolean` when `CI` is set to a value other than `true`, `false`, `1` or `0`, such as `TRUE` on Xcode Cloud. `CI` now counts as CI unless it is empty, `false`, `0`, `no` or `off`, in any case; `true`, `false`, `1` and `0` behave as before.
