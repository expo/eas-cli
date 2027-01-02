---
'@expo/build-tools': patch
---

Add the `git_user_name` and `git_user_email` inputs to `eas/start_sandbox`. The step writes them to the global git config as the default git identity of the sandbox.
