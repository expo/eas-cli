---
'@expo/worker': patch
---

Avoid npm `EEXIST` errors after selecting Node.js by using Corepack for explicit pnpm and Yarn pins only when a global install would conflict with its shims, leaving unpinned shims alone.
