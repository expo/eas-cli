---
'@expo/simulator-launcher': patch
'@expo/build-tools': patch
---

Clean up verified launcher and serve-sim processes after an unclaimed warm Simulator session reports a cleanup failure, and track unconfirmed cleanup separately in worker error reports.
