---
'eas-cli': minor
---

Keep the project icon on expo.dev the same as the app icon. After every build (`eas build`, `eas build --local`, `eas build:dev`, and builds triggered from GitHub or EAS Workflows), EAS CLI finds the app icon in the app config and sends its fingerprint to expo.dev, which decides whether to update the project icon.
