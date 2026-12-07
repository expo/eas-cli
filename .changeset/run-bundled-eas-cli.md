---
'@expo/build-tools': patch
'@expo/steps': patch
'@expo/worker': patch
---

Use the worker's bundled `eas-cli` version if possible and fall back to `npx` when the version is not bundled.
