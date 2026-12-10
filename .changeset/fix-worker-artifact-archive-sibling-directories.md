---
'@expo/worker': patch
'eas-cli-local-build-plugin': patch
---

Fix multi-file artifact archives where a file got a `../` path, which extraction skips, because the name of its directory started with the name of a sibling directory. Also fix the archive failing to build when a path in it starts with `@`.
