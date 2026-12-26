---
'@expo/build-tools': patch
'eas-cli-local-build-plugin': patch
---

Remove the temporary keychain of a local iOS build when the build is stopped, and remove the keychains that earlier local builds left in the keychain search list.
