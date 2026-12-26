---
'@expo/build-tools': patch
---

Remove the data that EAS Observe does not use from the source maps that builds upload, so that the source maps of larger apps fit in the 20 MiB limit.
