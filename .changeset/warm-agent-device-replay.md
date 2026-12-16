---
'@expo/simulator-launcher': patch
'@expo/build-tools': patch
---

Fix `.ad` and Maestro replay on warm iOS sessions that use agent-device 0.22. Retry cold if the warm daemon is missing either plugin.
