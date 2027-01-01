---
'eas-cli': minor
---

The project icon on expo.dev can come from an Xcode `.icon` file in the app config, exported with Icon Composer. When the app icon is a `.icon` file, `eas project:icon:set` stores the icon's fingerprint with the uploaded image, so builds on machines without Icon Composer stop asking for the image until the `.icon` file changes.
