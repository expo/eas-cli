---
'eas-cli': patch
---

Make `eas credentials` and `eas credentials:configure-build` read the app config with the same environment variables as `eas build`, including EAS environment variables, so that they use the credentials of the same app.
