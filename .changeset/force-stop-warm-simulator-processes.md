---
'@expo/simulator-launcher': patch
'@expo/build-tools': patch
'@expo/worker': patch
---

Let builds and workflows try a cold Simulator start after the worker stops a stalled warmup. Keep the full cleanup window for jobs that requested a warm Simulator.
