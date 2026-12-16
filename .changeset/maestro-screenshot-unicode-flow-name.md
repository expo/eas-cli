---
'@expo/build-tools': patch
---

Find the failure screenshot of a Maestro flow on iOS jobs when the flow name has a character with two Unicode forms, such as `é`. Java 17 on macOS writes the name of the flow's output directory in decomposed form, so the directory did not match the flow.
