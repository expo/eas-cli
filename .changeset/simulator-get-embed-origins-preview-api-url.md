---
'eas-cli': patch
---

Return `previewApiUrl` from `eas simulator:get --json` for private sessions that have frame ancestors or CORS origins, matching `eas simulator:start --json`.
