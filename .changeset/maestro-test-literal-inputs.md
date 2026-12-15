---
'@expo/build-tools': patch
---

Stop evaluating placeholders and shell syntax that appear inside resolved `eas/maestro_test` inputs. Values of `flow_path` and `app_path` are now literal. Each line of `flow_path` is passed to `maestro test` as one argument, so shell expansions (`$HOME`, `~`, glob patterns), extra `maestro` arguments and several paths on one line are no longer supported there. `app_path` still supports glob patterns, but no other shell expansions.
