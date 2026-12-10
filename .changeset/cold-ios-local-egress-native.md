---
'@expo/build-tools': patch
---

Use serve-sim's resident egress guard for cold iOS previews when the selected release supports it. The resident guard does not emit per-connection logs.
