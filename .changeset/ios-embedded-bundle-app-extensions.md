---
'@expo/build-tools': patch
---

Upload the app's own `main.jsbundle` and `app.manifest` as the iOS embedded update, instead of the first match in the IPA, which can belong to an app extension.
