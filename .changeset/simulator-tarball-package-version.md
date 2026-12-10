---
'@expo/build-tools': patch
---

Start a cold iOS Simulator session when its package version is a tarball URL, file, or git spec, instead of failing the `npm view` version lookup that a warm Simulator runs.
