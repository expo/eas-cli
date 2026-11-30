---
'@expo/build-tools': patch
---

Preserve explicit archive URL extensions when redirects omit them in `eas/download_build`, report invalid-APK `aapt2 dump badging` format failures in `eas/install_build` as `EAS_INSTALL_BUILD_INVALID_ARTIFACT` user errors without misclassifying local I/O errors, and install valid APKs even when downloaded with a non-`.apk` filename.
