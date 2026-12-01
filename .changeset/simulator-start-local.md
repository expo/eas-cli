---
'eas-cli': minor
---

Add `eas simulator:start --local` (experimental) to run a simulator session on a local iOS Simulator or Android emulator. It boots the `--device`, or reuses a running device, installs and launches the app from `--build-id`, `--build-fingerprint`, `--application-archive-url` or `--expo-go`, and writes `.env.eas-simulator`, which pins agent-device to the device for `eas simulator:exec`. `simulator:get`, `simulator:stop` and `simulator:logs` work on a local session. A local session needs no Expo Simulators access; a login is needed only for `--build-id` and `--build-fingerprint`.
