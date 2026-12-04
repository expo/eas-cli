---
'eas-cli': patch
---

Mint App Store Connect API key tokens for 19 minutes instead of 20, so Apple no longer rejects them with a 401 when the local clock is in sync or slightly ahead.
