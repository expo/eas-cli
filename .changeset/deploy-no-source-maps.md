---
'@expo/build-tools': patch
---

Pass `--no-source-maps` to `eas deploy` when `source_maps` is `false` in the workflows deploy step (previously the flag was omitted, so the default `true` ignored the input and server source maps were uploaded anyway).
