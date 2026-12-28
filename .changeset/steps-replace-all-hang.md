---
'@expo/steps': patch
---

Fix `replaceAll()` looping forever in workflow and custom build config expressions when the replacement contains the string it replaces, such as `replaceAll(ref, '/', '//')`, and insert `$` patterns in the replacement as they are.
