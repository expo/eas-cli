---
'@expo/build-tools': patch
'@expo/simulator-launcher': patch
---

Speed up warm iOS Simulator session startup by handling launcher state handoff in-process, adopting warm `serve-sim` directly over its local owner socket, using filesystem watching for state changes, and opening tool ngrok tunnels in parallel with app setup and web preview startup.
