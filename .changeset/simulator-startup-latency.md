---
'eas-cli': patch
'@expo/build-tools': patch
---

Reduce simulator session startup latency by polling faster during startup with backoff and removing redundant `sudo xcode-select -s` calls from iOS simulator sessions.
