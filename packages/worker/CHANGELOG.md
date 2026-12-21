# @expo/worker

## 28.5.0

No changes in this release.

## 28.4.1

No changes in this release.

## 28.4.0

No changes in this release.

## 28.3.1

No changes in this release.

## 28.3.0

### Patch Changes

- Copy the shared type declarations into the directory where the worker tarball is built, so build-tools compiles there. ([#5047](https://github.com/expo/eas-cli/pull/5047) by [@hSATAC](https://github.com/hSATAC))
- Skip the project dependencies report for build jobs that carry `builder`. ([#4933](https://github.com/expo/eas-cli/pull/4933) by [@hSATAC](https://github.com/hSATAC))

## 28.2.0

No changes in this release.

## 28.1.1

### Patch Changes

- Skip unused package-manager version checks during worker startup. ([#5030](https://github.com/expo/eas-cli/pull/5030) by [@gwdp](https://github.com/gwdp))

## 28.1.0

### Minor Changes

- Add `ios.uploadDebugSymbols` to build profiles, which uploads the dSYM archive of an iOS build to Expo Observe so native crashes are symbolicated. ([#4945](https://github.com/expo/eas-cli/pull/4945) by [@kadikraman](https://github.com/kadikraman))

## 28.0.0

### Patch Changes

- Tag the Sentry events of a device run session job with `deviceRunSessionId` and `jobRunId`, so an error in Sentry can be traced to one session. ([#4948](https://github.com/expo/eas-cli/pull/4948) by [@sjkim-expo](https://github.com/sjkim-expo))

## 27.11.0

No changes in this release.

## 27.10.0

No changes in this release.

## 27.9.0

No changes in this release.

## 27.8.0

No changes in this release.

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

### Patch Changes

- Use the sandbox worker token for sandbox jobs when www provides one, and keep Expo credentials out of the commands of those jobs. ([#4807](https://github.com/expo/eas-cli/pull/4807) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))

## 27.4.1

No changes in this release.

## 27.4.0

No changes in this release.

## 27.3.0

### Patch Changes

- Mask secrets in every record the worker process writes to its stdout: the build log records and the worker's own records. ([#4782](https://github.com/expo/eas-cli/pull/4782) by [@hSATAC](https://github.com/hSATAC))
- Stop warmup in the background for jobs that do not use the warm Simulator, so job setup does not wait for it. Before build-tools boots or clones a Simulator, it waits until the launcher's state file records that cleanup finished, and fails if cleanup does not finish in time. ([#4721](https://github.com/expo/eas-cli/pull/4721) by [@gwdp](https://github.com/gwdp))

## 27.2.0

### Patch Changes

- Run package-manager version queries in parallel during worker preparation. ([#4710](https://github.com/expo/eas-cli/pull/4710) by [@gwdp](https://github.com/gwdp))
- Start the Xcode version check in the background during worker tool preparation. Apply the Xcode 26.0 upload workaround when the query finishes, without delaying job startup. ([#4707](https://github.com/expo/eas-cli/pull/4707) by [@gwdp](https://github.com/gwdp))
- Allow jobs to skip installing the CocoaPods cache proxy with EAS_BUILD_DISABLE_COCOAPODS_CACHE_PLUGIN=1. ([#4709](https://github.com/expo/eas-cli/pull/4709) by [@gwdp](https://github.com/gwdp))

## 27.1.0

### Patch Changes

- Put the `NPM_TOKEN` registry credential in the builder's npm user config on EAS Build (`~/.npmrc`, or the file `NPM_CONFIG_USERCONFIG` names), where pnpm 10.34.2+ and 11.5.3+ still expand `${NPM_TOKEN}` (they ignore it in a project-level `.npmrc`). Explain what to change when the project's pnpm version needs a newer Node.js than the build runs, including when eas.json sets `node` or `pnpm`. ([#4729](https://github.com/expo/eas-cli/pull/4729) by [@hSATAC](https://github.com/hSATAC))

## 27.0.0

No changes in this release.

## 26.0.0

### Patch Changes

- Retry Node.js installation without the internal Node.js cache mirror when the first attempt fails, while preserving other configured mirrors. ([#3452](https://github.com/expo/eas-cli/pull/3452) by [@sjchmiela](https://github.com/sjchmiela))
- Mask secrets in every field of uploaded job log records, such as logged errors, not only in log messages. ([#4698](https://github.com/expo/eas-cli/pull/4698) by [@brentvatne](https://github.com/brentvatne))

## 25.3.0

No changes in this release.

## 25.2.0

No changes in this release.

## 25.1.1

No changes in this release.

## 25.1.0

No changes in this release.

## 25.0.0

### Patch Changes

- Call the device run session worker API with the session token when www provides one. ([#4615](https://github.com/expo/eas-cli/pull/4615) by [@szdziedzic](https://github.com/szdziedzic))
