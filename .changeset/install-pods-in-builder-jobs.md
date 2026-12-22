---
'@expo/build-tools': minor
---

Run an `eas/install_pods` step without `working_directory` in the `project_directory` of a build job with `builder` and `steps` when that directory has a Podfile, and skip the step when CocoaPods finds no Podfile.
