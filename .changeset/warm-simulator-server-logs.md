---
'@expo/build-tools': patch
'@expo/simulator-launcher': patch
---

Forward new warm serve-sim console output to the Simulator preview step. When the dedicated log is missing, forward startup and readiness diagnostics from the shared VM log.
