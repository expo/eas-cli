---
'@expo/build-tools': patch
'@expo/worker': patch
---

Mask the secrets that the build log masks in the errors, command output and other data that the worker sends to Sentry.
