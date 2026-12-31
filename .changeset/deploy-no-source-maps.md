---
'@expo/build-tools': patch
---

Pass `--no-source-maps` from an EAS Workflows deploy job when `source_maps` is false, so the command does not fall back to uploading source maps.
