---
'eas-cli': patch
---

Fetch only the newest TestFlight builds in `eas submit:status` instead of the whole build history, which took an hour or more on apps with many builds.
