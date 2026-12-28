---
'@expo/eas-build-job': minor
'@expo/build-tools': minor
'@expo/worker': patch
---

Run the `steps` of a build job with `builder`, where `eas/build` runs the default steps of the builder, and publish the `outputs` of the job. A build job with `builder` no longer runs the `eas-build-on-cancel` script. A build job accepts an output with an empty value.
