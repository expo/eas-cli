---
'eas-cli': minor
---

Add ML-DSA-87 code signing for EAS Update, selected by `updates.codeSigningMetadata.alg` in the app config.

Refuse to sign an update manifest that contains directive fields, and an ML-DSA-87 certificate file that apps cannot read.

Stop with an error when `updates.codeSigningMetadata` is set without `updates.codeSigningCertificate`. Such a project has code signing off, and its updates were published unsigned without a message. Add the certificate, or remove the metadata.

Reject reserved or invalid code signing key IDs before publishing.
