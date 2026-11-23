---
'@expo/build-tools': patch
---

Tell the `eas/run_agent` agent the ID of the Expo project its job belongs to, so it can pass it as `appId` to the Expo MCP tools without help from the prompt.
