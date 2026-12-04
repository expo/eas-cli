---
'@expo/eas-build-job': patch
'@expo/build-tools': patch
---

Validate Android `launch_args` against supported `am start` Intent options and argument arities before launching (options and values must be passed as separate tokens, such as `["-R", "2"]` instead of `["-R2"]`), and classify Android `am start` invalid argument and unregistered `open_url` scheme failures as `UserError`s (`EAS_LAUNCH_APPLICATION_INVALID_INPUT` and `EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME`).
