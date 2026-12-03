---
'eas-cli': patch
---

Auto-detect tvOS from `@react-native-tvos/config-tv`'s `isTV: true` plugin option in managed projects and pass `platforms: [TV_OS]` when `eas submit` creates an App Store Connect app for a tvOS project.
