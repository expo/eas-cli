---
'eas-cli': patch
---

Show a schema error instead of a raw `TypeError` when `eas workflow:validate` gets a workflow with missing or null `jobs`, a null job, or a top-level value that is not an object. Report other unexpected validator errors as EAS CLI bugs.
