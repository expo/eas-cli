---
'eas-cli': patch
---

Include Google Cloud Storage error details (`Code`, `Message`, and `Details`) when signed upload requests fail, log safe upload diagnostics with `EXPO_DEBUG=1`, and stop retrying non-retryable 4xx presigned POST uploads.
