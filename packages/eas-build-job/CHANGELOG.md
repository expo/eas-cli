# @expo/eas-build-job

## 28.5.0

No changes in this release.

## 28.4.1

No changes in this release.

## 28.4.0

No changes in this release.

## 28.3.1

No changes in this release.

## 28.3.0

### Minor Changes

- Add `android.uploadDebugSymbols` to build profiles, which uploads the R8 mapping file of an Android build to Expo Observe so Java and Kotlin crashes are deobfuscated. ([#5052](https://github.com/expo/eas-cli/pull/5052) by [@kadikraman](https://github.com/kadikraman))

## 28.2.0

No changes in this release.

## 28.1.1

No changes in this release.

## 28.1.0

### Minor Changes

- Add the `deploy` hook anchor so that workflow deploy jobs can run `before_deploy` and `after_deploy` hooks. ([#5016](https://github.com/expo/eas-cli/pull/5016) by [@hSATAC](https://github.com/hSATAC))
- Add `ios.uploadDebugSymbols` to build profiles, which uploads the dSYM archive of an iOS build to Expo Observe so native crashes are symbolicated. ([#4945](https://github.com/expo/eas-cli/pull/4945) by [@kadikraman](https://github.com/kadikraman))

### Patch Changes

- Validate Android `launch_args` against supported `am start` Intent options and argument arities before launching (options and values must be passed as separate tokens, such as `["-R", "2"]` instead of `["-R2"]`), and classify Android `am start` invalid argument and unregistered `open_url` scheme failures as `UserError`s (`EAS_LAUNCH_APPLICATION_INVALID_INPUT` and `EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME`). ([#4991](https://github.com/expo/eas-cli/pull/4991) by [@szdziedzic](https://github.com/szdziedzic))

## 28.0.0

### Minor Changes

- Add `builder` to the build metadata. ([#4918](https://github.com/expo/eas-cli/pull/4918) by [@hSATAC](https://github.com/hSATAC))
- Add the job schema for `builder: gradle`: `builder`, `projectDirectory`, `appIdentifier`, `keystoreName`, and `autoIncrement`. ([#4917](https://github.com/expo/eas-cli/pull/4917) by [@hSATAC](https://github.com/hSATAC))
- Add the job schema for `builder: xcode`: `builder`, `projectDirectory`, `projectFile`, `appIdentifier`, `distribution`, `enterpriseProvisioning`, and `autoIncrement`. ([#4916](https://github.com/expo/eas-cli/pull/4916) by [@hSATAC](https://github.com/hSATAC))

## 27.11.0

### Minor Changes

- Accept `issue_comment` as a `github.event_name` value in the workflow interpolation context. ([#4906](https://github.com/expo/eas-cli/pull/4906) by [@sswrk](https://github.com/sswrk))
- Support error occurrence events in Observe workflow context. ([#4860](https://github.com/expo/eas-cli/pull/4860) by [@AbbanMustafa](https://github.com/AbbanMustafa))

## 27.10.0

No changes in this release.

## 27.9.0

No changes in this release.

## 27.8.0

### Patch Changes

- Fix sizes of 102.4 GB and larger being printed with a value about a million times too large, and share one `formatBytes` helper between `eas-cli` and `build-tools`. ([#4854](https://github.com/expo/eas-cli/pull/4854) by [@vonovak](https://github.com/vonovak))

## 27.7.2

No changes in this release.

## 27.7.1

### Patch Changes

- Update `node-forge`, `tar`, `nanoid`, `minimatch`, `joi`, `ajv`, `yaml`, and `zod` to versions with fixes for published security advisories. ([#4847](https://github.com/expo/eas-cli/pull/4847) by [@tchayen](https://github.com/tchayen))

## 27.7.0

No changes in this release.

## 27.6.0

No changes in this release.

## 27.5.0

No changes in this release.

## 27.4.1

No changes in this release.

## 27.4.0

No changes in this release.

## 27.3.0

### Minor Changes

- Add optional Observe error context to workflow jobs. ([#4787](https://github.com/expo/eas-cli/pull/4787) by [@AbbanMustafa](https://github.com/AbbanMustafa))

## 27.2.0

No changes in this release.

## 27.1.0

No changes in this release.

## 27.0.0

No changes in this release.

## 26.0.0

### Major Changes

- Remove legacy artifact type exports and route workflow uploads through workflow storage without file-type categories. Preserve workflow uploads and Maestro reports. ([#4719](https://github.com/expo/eas-cli/pull/4719) by [@sjchmiela](https://github.com/sjchmiela))

### Minor Changes

- Export `validateAndroidLaunchOptions` and `quoteAndroidShellCommand` from `@expo/eas-build-job`, so Android launch arguments can be checked for NUL characters and length before a simulator session starts, and check them before the emulator boots in agent-device sessions. ([#4696](https://github.com/expo/eas-cli/pull/4696) by [@brentvatne](https://github.com/brentvatne))

## 25.3.0

No changes in this release.

## 25.2.0

No changes in this release.

## 25.1.1

No changes in this release.

## 25.1.0

No changes in this release.

## 25.0.0

No changes in this release.
