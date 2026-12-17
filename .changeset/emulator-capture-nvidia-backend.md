---
'@expo/build-tools': patch
---

Add the `experimental_emulator_capture_backend` input to `eas/start_android_emulator`. With `nvidia`, the emulator preloads the NVIDIA capture agent and starts with `-gpu host -feature -Vulkan` when the package has the agent and `nvidia-smi` finds a working driver; otherwise the default agent is used.
