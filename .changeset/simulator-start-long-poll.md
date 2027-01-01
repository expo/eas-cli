---
'eas-cli': patch
---

Use the long-poll `/v2/device-run-sessions/:id/wait` endpoint when waiting for a simulator session to become ready, falling back to GraphQL polling when the endpoint is unavailable.
