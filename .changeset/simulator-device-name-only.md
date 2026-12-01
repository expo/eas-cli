---
'eas-cli': patch
---

Reject iOS Simulator UDIDs in `--device` of `eas simulator:start`. Pass a Simulator name instead, because the UDIDs change when the Simulator images are updated.
