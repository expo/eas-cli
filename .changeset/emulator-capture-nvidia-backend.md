---
'@expo/build-tools': patch
---

Add the `experimental_emulator_capture_backend` input to `eas/start_android_emulator`. With `nvidia`, the emulator preloads the NVIDIA capture agent and starts with `-gpu host -feature -Vulkan`. The step fails when `nvidia-smi` does not find a working NVIDIA GPU, when the host is not Linux x86-64, when the install fails, or when the package has no NVIDIA agent (expo-emulator-capture 0.2.0 or later has it).
