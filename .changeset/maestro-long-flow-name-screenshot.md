---
'@expo/build-tools': patch
---

Find the failure screenshot of a Maestro flow whose name is over 234 bytes. Maestro 2.12.0 and later cut the name of the flow's output directory and add a hash, so the directory no longer matched the flow.
