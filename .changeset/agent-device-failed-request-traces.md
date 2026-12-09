---
'@expo/build-tools': patch
'@expo/simulator-launcher': patch
---

Add a typed trace summary and `error_code`/`failing_phase` command metric tags to failed agent-device requests, collect the unread tail of a rotated agent-device event log, and raise the agent-device event log rotation size to 50 MiB on warm Simulator sessions.
