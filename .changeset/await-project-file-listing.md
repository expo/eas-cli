---
'@expo/build-tools': patch
---

List the project files before the "Prepare project" phase ends, so that builds with steps keep their project file list when `eas/checkout` moves the project directory.
