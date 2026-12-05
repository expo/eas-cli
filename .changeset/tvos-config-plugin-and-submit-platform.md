---
'eas-cli': patch
---

Auto-detect tvOS from `@react-native-tvos/config-tv`'s `isTV: true` plugin option in managed projects and pass the resolved Apple platform (such as `TV_OS`) when `eas submit` creates an App Store Connect app record.
