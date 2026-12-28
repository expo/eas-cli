# @expo/steps

## 28.5.0

No changes in this release.

## 28.4.1

No changes in this release.

## 28.4.0

### Patch Changes

- Log the display name of a skipped step in its start line. The line had the literal text `${this.displayName}`. ([#5080](https://github.com/expo/eas-cli/pull/5080) by [@hSATAC](https://github.com/hSATAC))

## 28.3.1

No changes in this release.

## 28.3.0

No changes in this release.

## 28.2.0

No changes in this release.

## 28.1.1

No changes in this release.

## 28.1.0

No changes in this release.

## 28.0.0

### Patch Changes

- Stop evaluating placeholders that appear inside already interpolated values, such as step outputs. Nested references like `${ steps.${{ env.ID }}.out }` are no longer supported. ([#4999](https://github.com/expo/eas-cli/pull/4999) by [@sswrk](https://github.com/sswrk))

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

No changes in this release.

## 27.4.1

No changes in this release.

## 27.4.0

No changes in this release.

## 27.3.0

No changes in this release.

## 27.2.0

No changes in this release.

## 27.1.0

No changes in this release.

## 27.0.0

No changes in this release.

## 26.0.0

### Patch Changes

- Stop printing workflow hook parsing messages in build logs: native builds showed them under an "Unknown build phase" group, and custom builds warned about unknown hook keys and hooks on steps that never run. ([#4717](https://github.com/expo/eas-cli/pull/4717) by [@hSATAC](https://github.com/hSATAC))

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
