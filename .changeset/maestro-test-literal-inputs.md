---
'@expo/build-tools': patch
---

Stop evaluating placeholders and shell syntax that appear inside resolved `eas/maestro_test` inputs. Values of `flow_path` and `app_path` are now literal, so shell expansions like `$HOME` and extra `maestro` arguments in `flow_path` are no longer supported.
