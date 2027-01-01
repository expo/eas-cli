---
'@expo/build-tools': patch
'@expo/simulator-launcher': patch
'eas-cli': patch
---

Warm iOS Simulators keep the EAS-managed agent-device version by default. Use `--package-version latest` or specify a version to refresh agent-device without restarting the Simulator or serve-sim.
