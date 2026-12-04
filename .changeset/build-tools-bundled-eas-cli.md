---
'@expo/build-tools': patch
'@expo/worker': patch
---

Run build-side `eas-cli` commands on EAS workers with the `eas-cli` bundled in the worker instead of downloading it with `npx`. Local builds still use `npx`.
