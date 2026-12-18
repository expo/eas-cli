---
'@expo/simulator-launcher': patch
'@expo/build-tools': patch
---

Drain exited detached service process groups, escalate stalled service stops to `SIGKILL`, and fail fast when a warm Simulator controller exits before confirming cleanup.
