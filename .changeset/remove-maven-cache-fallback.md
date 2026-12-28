---
'@expo/worker': patch
---

Remove the Google, Maven Central and Gradle Plugin Portal fallbacks from the worker's Gradle init script. They were searched before the repositories a project declares, so a rate limit on Maven Central failed Android builds for modules that were already in `node_modules`.
