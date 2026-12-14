---
'@expo/simulator-launcher': patch
'@expo/build-tools': patch
'@expo/worker': patch
---

Give unclaimed warm Simulator cleanup 30 seconds, force-stop verified leftover processes, and try cold startup on the same worker.
