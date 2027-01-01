---
'@expo/build-tools': patch
---

Add the optional input `snapshot_device_name` to `eas/start_android_emulator` and `eas/start_agent_device_session`. With it, the worker starts that AVD of the VM image from its Quick Boot snapshot and creates no device. It makes one start attempt, and fails when the image has no snapshot of that AVD. Without it, nothing changes.
