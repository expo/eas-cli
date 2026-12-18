---
'eas-cli': minor
---

Add ML-DSA-87 code signing for EAS Update, selected by `updates.codeSigningMetadata.alg` in the app config.

Refuse to sign an update manifest that contains directive fields, and an ML-DSA-87 certificate file that apps cannot read.
