---
'@expo/worker': patch
---

Avoid npm install conflicts with Corepack shims by activating explicit pnpm and Yarn pins as defaults even when they match the image, while honoring the project's `packageManager`.
