---
'@expo/build-tools': patch
---

Add a health event input to the device run session activity writer that does not reset the idle timer, pass tool tunnels an activity sink with a final-aggregate handoff before the writer closes, and report command, health event and event collector availability metrics with only enum tags.
