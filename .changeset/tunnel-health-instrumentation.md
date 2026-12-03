---
'@expo/build-tools': patch
---

Instrument `ngrokTunnel` to report local unhealthy and recovered health probes on both recovery paths, adopted tunnel reopens, and aggregated per-socket-pair proxy connection errors via the session activity sink.
