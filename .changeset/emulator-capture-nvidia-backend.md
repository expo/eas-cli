---
'@expo/build-tools': patch
---

Add the `experimental_emulator_capture_backend` input to `eas/start_android_emulator`, and add both experimental emulator capture inputs to `eas/start_agent_device_session`. With `nvidia`, the emulator preloads the NVIDIA capture agent and starts with `-gpu host -feature -Vulkan`. The step fails when `nvidia-smi` does not find a working NVIDIA GPU, when the host is not Linux x86-64, when the install fails, when the package has no NVIDIA agent (expo-emulator-capture 0.2.0 or later has it), or when the session starts no Android Emulator of its own (AIM or iOS). The emulator capture now works in every Android session type: web preview, Argent, Appium and agent-device.
