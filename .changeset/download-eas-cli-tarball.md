---
'@expo/build-tools': patch
'@expo/steps': patch
'@expo/worker': patch
---

Download the `eas-cli` tarball of the job's version on the first `eas-cli` call in a worker job, and fall back to `npx` when the download fails.
