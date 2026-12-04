---
'eas-cli': patch
'@expo/worker': patch
'@expo/build-tools': patch
---

Reduce simulator session startup latency by polling faster during startup with backoff, skipping unused package-manager version probes in worker setup, and skipping redundant `xcode-select -s` calls when Xcode is already active.
