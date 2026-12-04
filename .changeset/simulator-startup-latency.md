---
'eas-cli': patch
'@expo/worker': patch
'@expo/build-tools': patch
---

Reduce simulator session startup latency by polling faster during startup with backoff, skipping unused package-manager version probes in worker setup, and removing redundant `sudo xcode-select -s` calls from iOS simulator sessions.
