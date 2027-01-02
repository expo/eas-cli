---
'@expo/build-tools': patch
'@expo/worker': patch
'eas-cli-local-build-plugin': patch
---

Upload local EAS builds with the same version that was used to produce the build by consistently reading `cli.version` in eas.json insteading of fetching the latest version
