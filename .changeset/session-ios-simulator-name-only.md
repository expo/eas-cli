---
'@expo/build-tools': patch
---

Reject iOS Simulator UDIDs in the `device_identifier` input of device run sessions. Sessions select the iOS Simulator by name only, because the UDIDs change when the Simulator images are updated.
