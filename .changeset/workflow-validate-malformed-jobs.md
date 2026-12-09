---
'eas-cli': patch
---

Show a schema error instead of a raw `TypeError` when `eas workflow:validate` gets a workflow with missing, null, or non-object `jobs`, or a null job. Report other unexpected validator errors as EAS CLI bugs.
