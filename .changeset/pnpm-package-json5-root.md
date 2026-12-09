---
'eas-cli': patch
---

Read `package.json5` or `package.yaml` for the `eas-cli` dependency notice when a workspace root has no `package.json`, such as a pnpm root, instead of failing with `ENOENT`.
