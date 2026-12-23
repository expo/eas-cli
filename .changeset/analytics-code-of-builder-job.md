---
'@expo/worker': patch
---

Send the error code `UNKNOWN_CUSTOM_BUILD_ERROR` to analytics when a build job with `builder` and `steps` fails with an unknown error. The build already has this code.
