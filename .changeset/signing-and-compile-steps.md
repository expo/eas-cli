---
'@expo/build-tools': minor
---

Add the `eas/xcode_configure_signing`, `eas/gradle_configure_signing`, `eas/xcode_build` and `eas/gradle_build` steps for build jobs. In jobs with `builder: gradle`, `application_archive_path` can also be a file name with characters of a glob pattern, such as `MyApp (1).apk`.
