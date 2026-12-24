---
'eas-cli': patch
---

Validate workflows called through `uses` in `eas workflow:validate`, like `eas workflow:run` does. The command now fails when a called file is missing or is not valid YAML.
