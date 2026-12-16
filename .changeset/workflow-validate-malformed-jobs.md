---
'eas-cli': patch
---

Show a schema error instead of a raw `TypeError` when `eas workflow:validate` gets a workflow with missing or null `jobs`, a null job, or a top-level value that is not an object. If a local check fails with an unexpected error, say which check failed, ask the user to check the file, and ask for a bug report only if the file is correct.
