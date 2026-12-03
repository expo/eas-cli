---
'@expo/build-tools': patch
'@expo/simulator-launcher': patch
---

Use serve-sim's resident egress guard when adopting an opted-in warm iOS Simulator. Set the same exact compatible serve-sim version in the launcher and worker. Multi-device pools keep ordinary warmup and use cold startup for local egress.
