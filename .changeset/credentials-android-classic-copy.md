---
'eas-cli': patch
---

Copy the classic Android keystore of an app to EAS in `eas build --non-interactive` when the app has no build credentials there, instead of generating a new keystore that cannot sign updates of the app.
