---
'@expo/worker': patch
---

Keep the worker running when its own log cannot be written because the disk of the macOS VM is full. The build now fails with the real error instead of a lost connection to the worker.
