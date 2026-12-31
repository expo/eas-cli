---
'eas-cli': patch
---

Print an error that says to install the project's dependencies when they aren't installed and EAS CLI needs them to read the app config, instead of a confusing module resolution error. Projects without the `expo` package get an error that says to add it.
