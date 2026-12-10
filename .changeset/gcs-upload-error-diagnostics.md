---
'eas-cli': patch
---

Include Google Cloud Storage error details (`Code`, `Message`, and `Details`) and a `Details for support` line (the UTC time and, when available, the upload ID and bucket) when signed upload requests fail, log safe upload diagnostics with `EXPO_DEBUG=1`, and stop retrying non-retryable 4xx presigned POST uploads.
