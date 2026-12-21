# @expo/build-tools

## 28.5.0

### Patch Changes

- Deny the Claude Code agent of `eas/run_agent` every MCP tool that the `allowed_tools` of its server leaves out. ([#5108](https://github.com/expo/eas-cli/pull/5108) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))
- Stop the Claude Code agent of `eas/run_agent` from attaching files that its prompt `@`-mentions, and update Claude Code to 2.1.347. ([#5114](https://github.com/expo/eas-cli/pull/5114) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))
- Find the failure screenshot of a Maestro flow whose name is over 234 bytes. Maestro 2.12.0 and later cut the name of the flow's output directory and add a hash, so the directory no longer matched the flow. ([#5109](https://github.com/expo/eas-cli/pull/5109) by [@hSATAC](https://github.com/hSATAC))
- Find the failure screenshot of a Maestro flow on iOS jobs when the flow name has a character with two Unicode forms, such as `é`. Java 17 on macOS writes the name of the flow's output directory in decomposed form, so the directory did not match the flow. ([#5110](https://github.com/expo/eas-cli/pull/5110) by [@hSATAC](https://github.com/hSATAC))

## 28.4.1

### Patch Changes

- Bump `@expo/repack-app` to `0.11.0`, which adds the `appVersion` and `appBuildVersion` options and the Apple TV and Android TV icon and iOS signing fixes from 0.10.x. ([#5107](https://github.com/expo/eas-cli/pull/5107) by [@douglowder](https://github.com/douglowder))
- Pass the build number and app version that EAS assigned to the job to `@expo/repack-app` in `eas/repack`, so that a repacked app can carry the build number that EAS records. ([#4797](https://github.com/expo/eas-cli/pull/4797) by [@benjaminkomen](https://github.com/benjaminkomen))

## 28.4.0

### Minor Changes

- Let each MCP server in the `EAS_AGENT_RUN_MCP_SERVERS` environment variable of `eas/run_agent` list the only tools the agent may call in an optional `allowed_tools`. ([#5012](https://github.com/expo/eas-cli/pull/5012) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))
- Connect the agent of `eas/run_agent` to the HTTP MCP servers in the `EAS_AGENT_RUN_MCP_SERVERS` environment variable, and stop the run when one of them does not connect. ([#4947](https://github.com/expo/eas-cli/pull/4947) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))

### Patch Changes

- Lease agent run provider credentials with the job's agent run worker token instead of `EXPO_TOKEN`. ([#5078](https://github.com/expo/eas-cli/pull/5078) by [@sswrk](https://github.com/sswrk))
- Start a cold iOS Simulator session when its package version is a tarball URL, file, or git spec, instead of failing the `npm view` version lookup that a warm Simulator runs. ([#5086](https://github.com/expo/eas-cli/pull/5086) by [@ericyd](https://github.com/ericyd))
- Skip `pod install` and the CocoaPods cache for iOS projects that use Swift Package Manager. ([#5105](https://github.com/expo/eas-cli/pull/5105) by [@chrfalch](https://github.com/chrfalch))

## 28.3.1

### Patch Changes

- Collect agent-device 0.22 session events, so agent-device Simulator sessions on a cold simulator, such as local egress sessions, no longer stop at their idle timeout while commands run. ([#5095](https://github.com/expo/eas-cli/pull/5095) by [@alanjhughes](https://github.com/alanjhughes))
- Update the Codex CLI used by agent jobs to `0.177.3` so they can use newer models. ([#5096](https://github.com/expo/eas-cli/pull/5096) by [@brentvatne](https://github.com/brentvatne))

## 28.3.0

### Minor Changes

- Add `android.uploadDebugSymbols` to build profiles, which uploads the R8 mapping file of an Android build to Expo Observe so Java and Kotlin crashes are deobfuscated. ([#5052](https://github.com/expo/eas-cli/pull/5052) by [@kadikraman](https://github.com/kadikraman))
- Upload a small WebP copy of each simulator session screenshot wider than 480 px as a `screenshot-thumbnail` artifact, so the website lists load faster. The screenshot and its copy share a `thumbnailKey` in their metadata. A separate queue makes the copies, so a slow copy never delays a screenshot upload. `eas simulator:get` does not show these copies. ([#4871](https://github.com/expo/eas-cli/pull/4871) by [@szdziedzic](https://github.com/szdziedzic))
- Save the name, identifier, version and build version of the built app, and the hash and message of the checked-out commit, to the build metadata of build jobs that carry `builder: xcode`. ([#4997](https://github.com/expo/eas-cli/pull/4997) by [@hSATAC](https://github.com/hSATAC))
- Set the build number of the Xcode project when a build job with `builder: xcode` carries `autoIncrement`. ([#4979](https://github.com/expo/eas-cli/pull/4979) by [@hSATAC](https://github.com/hSATAC))
- Run the Xcode build steps when the build job carries `builder: xcode`. ([#4932](https://github.com/expo/eas-cli/pull/4932) by [@hSATAC](https://github.com/hSATAC))

### Patch Changes

- Open Android development-client server URLs in the installed app's initial intent when no launch arguments are supplied. ([#5049](https://github.com/expo/eas-cli/pull/5049) by [@vonovak](https://github.com/vonovak))
- End a Simulator session with a system error (tracking code `EAS_ANDROID_EMULATOR_EXITED_UNEXPECTEDLY`) when its Android Emulator exits without the worker stopping it, so the session ends as errored instead of stopped. ([#5046](https://github.com/expo/eas-cli/pull/5046) by [@sjkim-expo](https://github.com/sjkim-expo))
- Resolve the Android launcher activity with the package manager of the emulator after `eas/install_build` installs the app, instead of `aapt2 dump badging`, so a launcher that the app disabled is never launched. Skip launchers that `adb shell am start` cannot start (not exported, or protected by an `android:permission` that the shell does not hold), and prefer launchers that require no permission. Prefer `LEANBACK_LAUNCHER` on Android TV and `LAUNCHER` on other devices. Launcher resolution requires Android 7.0 (API level 24) or newer. `eas/launch_application` resolves the launcher the same way when `activity_name` is not set or empty, adds the `MAIN` action when it launches a launcher activity (also when `activity_name` comes from `eas/install_build`) and `launch_args` sets no action, data URI, MIME type, or category, and uses the last `--user` from `launch_args` for the launch and `open_url`. ([#4988](https://github.com/expo/eas-cli/pull/4988) by [@szdziedzic](https://github.com/szdziedzic))
- Send the display rotation with Android session previews by capturing them through serve-emu's automated screenshot, and keep adb screencap for expo-device-hub versions without it and for captures that serve-emu cannot take. ([#4994](https://github.com/expo/eas-cli/pull/4994) by [@gwdp](https://github.com/gwdp))
- Preserve explicit archive URL extensions when redirects omit them in `eas/download_build`, report invalid-APK `aapt2 dump badging` format failures in `eas/install_build` as `EAS_INSTALL_BUILD_INVALID_ARTIFACT` user errors without misclassifying local I/O errors, and install valid APKs even when downloaded with a non-`.apk` filename. ([#4986](https://github.com/expo/eas-cli/pull/4986) by [@szdziedzic](https://github.com/szdziedzic))
- Handle Android `am start -W` multi-attempt (`-R`) exit-0 launch failures and prefer terminal `Error type 3` activity-class diagnostics over echoed intent lines in `eas/launch_application`. ([#5032](https://github.com/expo/eas-cli/pull/5032) by [@szdziedzic](https://github.com/szdziedzic))
- Capture iOS session previews as serve-sim exec-ws binary output instead of a staged file path. ([#4993](https://github.com/expo/eas-cli/pull/4993) by [@gwdp](https://github.com/gwdp))
- Send the display rotation that serve-sim reports with iOS session previews. ([#4891](https://github.com/expo/eas-cli/pull/4891) by [@gwdp](https://github.com/gwdp))
- Use the screenshot path returned by serve-sim for session previews, and reject paths outside the requested capture. ([#4840](https://github.com/expo/eas-cli/pull/4840) by [@gwdp](https://github.com/gwdp))
- Tell the `eas/run_agent` agent the ID of the Expo project its job belongs to, so it can pass it as `appId` to the Expo MCP tools without help from the prompt. ([#4937](https://github.com/expo/eas-cli/pull/4937) by [@sswrk](https://github.com/sswrk))
- Reduce simulator session startup latency by polling faster during startup with backoff and removing redundant `sudo xcode-select -s` calls from iOS simulator sessions. ([#5031](https://github.com/expo/eas-cli/pull/5031) by [@szdziedzic](https://github.com/szdziedzic))

## 28.2.0

No changes in this release.

## 28.1.1

No changes in this release.

## 28.1.0

### Minor Changes

- Add the `eas/download_sandbox_artifact` workflow function, which downloads an artifact that a sandbox uploaded. It finds the artifact by `artifact_id`, or by `agent_run_id` and `name`. ([#4878](https://github.com/expo/eas-cli/pull/4878) by [@sswrk](https://github.com/sswrk))
- Add `ios.uploadDebugSymbols` to build profiles, which uploads the dSYM archive of an iOS build to Expo Observe so native crashes are symbolicated. ([#4945](https://github.com/expo/eas-cli/pull/4945) by [@kadikraman](https://github.com/kadikraman))

### Patch Changes

- Log the exit code, signal, and time when the Android Emulator exits without the worker stopping it, in the job log and in the emulator output log. Session status does not change. ([#4949](https://github.com/expo/eas-cli/pull/4949) by [@sjkim-expo](https://github.com/sjkim-expo))
- Load Argent's native devtools in iOS Simulator sessions with local egress, which reported `stale_process` for every app. ([#4981](https://github.com/expo/eas-cli/pull/4981) by [@szdziedzic](https://github.com/szdziedzic))
- Classify iOS Simulator incompatible architecture (`EAS_INSTALL_APPLICATION_INCOMPATIBLE_ARCH`), incompatible device family (`EAS_INSTALL_APPLICATION_INCOMPATIBLE_DEVICE_FAMILY`), and unregistered `open_url` scheme (`EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME`) `simctl` failures as user errors in both `serve-sim` actions and direct `install_build`/`launch_application` steps. ([#4990](https://github.com/expo/eas-cli/pull/4990) by [@szdziedzic](https://github.com/szdziedzic))
- Remove the redundant `bytes` suffix from the archive size in the `eas/download_build` log, so it reads `128 MB` instead of `128 MB bytes`. ([#4975](https://github.com/expo/eas-cli/pull/4975) by [@sjkim-expo](https://github.com/sjkim-expo))
- Fix warm Simulator sessions showing Activity from before the session started. ([#5010](https://github.com/expo/eas-cli/pull/5010) by [@gwdp](https://github.com/gwdp))
- Validate Android `launch_args` against supported `am start` Intent options and argument arities before launching (options and values must be passed as separate tokens, such as `["-R", "2"]` instead of `["-R2"]`), and classify Android `am start` invalid argument and unregistered `open_url` scheme failures as `UserError`s (`EAS_LAUNCH_APPLICATION_INVALID_INPUT` and `EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME`). ([#4991](https://github.com/expo/eas-cli/pull/4991) by [@szdziedzic](https://github.com/szdziedzic))
- Forward new warm serve-sim console output to the Simulator preview step. When the dedicated log is missing, forward startup and readiness diagnostics from the shared VM log. ([#4881](https://github.com/expo/eas-cli/pull/4881) by [@gwdp](https://github.com/gwdp))

## 28.0.0

### Minor Changes

- Run the `after_checkout` workflow hook in build jobs that do not use custom steps. ([#4920](https://github.com/expo/eas-cli/pull/4920) by [@hSATAC](https://github.com/hSATAC))
- Add optional `model` and `effort` inputs to `eas/run_agent` that select the model and the reasoning effort level the agent CLI uses. ([#4936](https://github.com/expo/eas-cli/pull/4936) by [@sswrk](https://github.com/sswrk))

### Patch Changes

- Validate Android `system_image_package` format and host architecture before calling `sdkmanager`, fail fast on deterministic `sdkmanager` package-not-found errors, and detect premature Android emulator exits during startup while surfacing the emulator output tail in error messages. ([#4985](https://github.com/expo/eas-cli/pull/4985) by [@szdziedzic](https://github.com/szdziedzic))
- Let the Android Appium remote session download a Chromedriver that matches the app's WebView, so clients can switch to a `WEBVIEW` context. ([#4982](https://github.com/expo/eas-cli/pull/4982) by [@szdziedzic](https://github.com/szdziedzic))
- Keep Appium command list generation on drivers compatible with Appium 3 and add a summary for supported device buttons. ([#4896](https://github.com/expo/eas-cli/pull/4896) by [@gwdp](https://github.com/gwdp))
- Send an `Idempotency-Key` header when creating device run session and sandbox artifact upload sessions, reuse it when an upload is retried, and stop retrying an upload that EAS rejects. ([#4877](https://github.com/expo/eas-cli/pull/4877) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))
- Upgrade the ngrok SDK to 1.8.0 to cap reconnect backoff at 30 seconds. ([#4950](https://github.com/expo/eas-cli/pull/4950) by [@szdziedzic](https://github.com/szdziedzic))
- Cancel the requests of a Datadog metric or log upload after 10 seconds, so a stalled upload cannot hold the job result. ([#4894](https://github.com/expo/eas-cli/pull/4894) by [@szdziedzic](https://github.com/szdziedzic))
- Tag the Sentry events of a device run session job with `deviceRunSessionId` and `jobRunId`, so an error in Sentry can be traced to one session. ([#4948](https://github.com/expo/eas-cli/pull/4948) by [@sjkim-expo](https://github.com/sjkim-expo))
- Skip macOS AppleDouble (`._*`) and `__MACOSX` entries when extracting build archives in `downloadBuildAsync`, ignore non-directory and nested `.app` entries during artifact selection, and sort matched artifacts deterministically by path depth and name. ([#4984](https://github.com/expo/eas-cli/pull/4984) by [@szdziedzic](https://github.com/szdziedzic))
- Stop forcing the lavapipe renderer when starting Android emulators with experimental emulator capture, and remove the unused `extraArgs` option of `AndroidEmulatorUtils.startAsync`. ([#4898](https://github.com/expo/eas-cli/pull/4898) by [@krystofwoldrich](https://github.com/krystofwoldrich))
- Remote device run sessions now end the running apps on the Simulator or emulator when the session stops, so a dev server reached through a tunnel drops the app's debugger page instead of listing it until the dev server restarts. ([#4904](https://github.com/expo/eas-cli/pull/4904) by [@vonovak](https://github.com/vonovak))
- Avoid ephemeral port collisions when launching `expo-device-hub`, `serve-sim`, and local egress servers by probing non-ephemeral local ports and retrying cold session host launches on port-in-use startup failures. ([#4987](https://github.com/expo/eas-cli/pull/4987) by [@szdziedzic](https://github.com/szdziedzic))
- Report an iOS Simulator app install that fails with "Requires a Newer Version of iOS" as the user error `EAS_INSTALL_APPLICATION_REQUIRES_NEWER_IOS`, with a message that asks for a Simulator device whose iOS version meets the app's minimum, or a lower iOS deployment target. Other install failures still report `SERVER_ERROR`. ([#4910](https://github.com/expo/eas-cli/pull/4910) by [@sjkim-expo](https://github.com/sjkim-expo))
- Report Datadog metrics for the opens, startups, and stops of ngrok tunnels in device run sessions. ([#4894](https://github.com/expo/eas-cli/pull/4894) by [@szdziedzic](https://github.com/szdziedzic))
- Reject iOS Simulator UDIDs in the `device_identifier` input of device run sessions. Sessions select the iOS Simulator by name only, because the UDIDs change when the Simulator images are updated. ([#5002](https://github.com/expo/eas-cli/pull/5002) by [@krystofwoldrich](https://github.com/krystofwoldrich))
- Retry application archive downloads after HTTP 408, 429, 500, 502, 503, or 504 responses. ([#4897](https://github.com/expo/eas-cli/pull/4897) by [@gwdp](https://github.com/gwdp))
- Send the reason when the worker stops a Simulator session: `idle_timeout` after the idle timeout, and `max_duration` when the session reaches its maximum duration, which now also stops the session through the worker stop route. A canceled build step sends no stop. ([#4911](https://github.com/expo/eas-cli/pull/4911) by [@sjkim-expo](https://github.com/sjkim-expo))

## 27.11.0

### Minor Changes

- Report the identifier of the installed app as `applicationIdentifier` in the agent-device remote config, so clients can attach to the app of an `application_archive_url` session. ([#4831](https://github.com/expo/eas-cli/pull/4831) by [@expo-tuft](https://github.com/apps/expo-tuft))
- Count Android web preview input as session activity, so `max_idle_time_minutes` works on Android sessions. `eas/start_serve_sim_remote_session` no longer rejects it on Android; the API does not accept an idle timeout for Android web-preview-only sessions yet. ([#4890](https://github.com/expo/eas-cli/pull/4890) by [@szdziedzic](https://github.com/szdziedzic))
- Add start and collect steps that attach serve-sim simulator crash reports to device run sessions as IPS files. ([#4596](https://github.com/expo/eas-cli/pull/4596) by [@gwdp](https://github.com/gwdp))
- Add start and collect steps that attach serve-sim network captures to device run sessions as HAR files. ([#4495](https://github.com/expo/eas-cli/pull/4495) by [@gwdp](https://github.com/gwdp))

### Patch Changes

- Default `fastlane gym` dSYM compression level to 1. ([#4909](https://github.com/expo/eas-cli/pull/4909) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))
- A successful remote device run session no longer fails when its agent-device, Appium, or Argent tunnel does not stop within its time-out. ([#4893](https://github.com/expo/eas-cli/pull/4893) by [@szdziedzic](https://github.com/szdziedzic))

## 27.10.0

### Minor Changes

- Add the experimental `experimental_emulator_capture_version` input to `eas/start_android_emulator`. The Android Emulator then preloads that version of the `expo-emulator-capture` agent and uses the lavapipe renderer, and later steps start expo-device-hub with the emulator capture on. When the agent cannot install, the emulator starts as before. Only web preview sessions support the capture for now, so other session types fail with an error when the input is set. ([#4827](https://github.com/expo/eas-cli/pull/4827) by [@krystofwoldrich-agent](https://github.com/krystofwoldrich-agent))

### Patch Changes

- Retry the first ngrok tunnel open of a device run session up to two times when ngrok rejects it with ERR_NGROK_802. The first open now waits 19 seconds instead of 15, so a tunnel that opens late is kept instead of closed. Startup can be cancelled during the retries, and a preview tunnel stops retrying when its session host finishes. ([#4874](https://github.com/expo/eas-cli/pull/4874) by [@szdziedzic](https://github.com/szdziedzic))
- Run worker SSH sessions as detached upterm sessions that reconnect on their own under the same session ID, and stop them with `upterm session stop`. ([#4857](https://github.com/expo/eas-cli/pull/4857) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))
- Run the command a client passes with `eas workflow:ssh <id> <command>` in worker SSH sessions, in the build directory. ([#4863](https://github.com/expo/eas-cli/pull/4863) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))
- Always download upterm for worker SSH sessions instead of using an `upterm` found on `PATH`. ([#4859](https://github.com/expo/eas-cli/pull/4859) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))

## 27.9.0

No changes in this release.

## 27.8.0

### Patch Changes

- Point expo-device-hub at the scrcpy server copy in the `turtle-v2` bucket in Android device sessions, so a failed GitHub release download no longer fails the session. expo-device-hub falls back to GitHub when the copy is missing. ([#4848](https://github.com/expo/eas-cli/pull/4848) by [@sjkim-expo](https://github.com/sjkim-expo))
- Fix black iOS session preview artifacts on multi-display Simulators by capturing the active display through serve-sim. ([#4777](https://github.com/expo/eas-cli/pull/4777) by [@gwdp](https://github.com/gwdp))

  Skip automatic previews on older serve-sim versions that cannot exclude them from idle activity.

- Report flow tags with the Maestro test results of jobs that run `maestro-runner`. The tags are read from the runner's `report.json`. ([#4853](https://github.com/expo/eas-cli/pull/4853) by [@hSATAC](https://github.com/hSATAC))
- Send the session preview size to `preview-upload-session` and refresh it when the size changes. ([#4864](https://github.com/expo/eas-cli/pull/4864) by [@hirbod](https://github.com/hirbod))
- Send the width, height and source of simulator session screenshots (manual, agent-device and Argent, including Argent screenshot diffs) as artifact metadata, read from the image header. ([#4858](https://github.com/expo/eas-cli/pull/4858) by [@hirbod](https://github.com/hirbod))
- Fix sizes of 102.4 GB and larger being printed with a value about a million times too large, and share one `formatBytes` helper between `eas-cli` and `build-tools`. ([#4854](https://github.com/expo/eas-cli/pull/4854) by [@vonovak](https://github.com/vonovak))

## 27.7.2

### Patch Changes

- Start SSH session shells in the job's build directory instead of the worker's directory. ([#4843](https://github.com/expo/eas-cli/pull/4843) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))

## 27.7.1

### Patch Changes

- Update `node-forge`, `tar`, `nanoid`, `minimatch`, `joi`, `ajv`, `yaml`, and `zod` to versions with fixes for published security advisories. ([#4847](https://github.com/expo/eas-cli/pull/4847) by [@tchayen](https://github.com/tchayen))
- Strip the GitHub repository access token from the git remote before a sandbox agent starts. ([#4826](https://github.com/expo/eas-cli/pull/4826) by [@sswrk](https://github.com/sswrk))

## 27.7.0

### Patch Changes

- Record Android emulator output and, when selected, device logcat during simulator sessions, and upload the last 20 MiB of each as a session artifact. ([#4822](https://github.com/expo/eas-cli/pull/4822) by [@vonovak](https://github.com/vonovak))

## 27.6.0

### Minor Changes

- Reuse compatible prefetched Appium and XCUITest files without removing them during cleanup. Resolve explicit package versions, including `latest`, and reuse prepared tools only when they match. Use the launcher's runtime serve-sim version for warm adoption and recordings, including prereleases. ([#4837](https://github.com/expo/eas-cli/pull/4837) by [@gwdp](https://github.com/gwdp))

### Patch Changes

- Stop waiting for `com.apple.datamigrator` to exit before an iOS Simulator on iOS 27.2 or later counts as ready; there it stays resident, so the wait never finished. Earlier runtimes keep the wait. Take the readiness screenshot from the first integrated screen when the device lists several, so the iPhone Duo on iOS 27.2 passes the check. ([#4816](https://github.com/expo/eas-cli/pull/4816) by [@hSATAC](https://github.com/hSATAC))
- Require the sandbox worker token for sandbox jobs and remove the sandbox GraphQL fallback. ([#4808](https://github.com/expo/eas-cli/pull/4808) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))

## 27.5.0

### Patch Changes

- Stop an agent-device session that is still starting up when it is stopped. ([#4666](https://github.com/expo/eas-cli/pull/4666) by [@gwdp](https://github.com/gwdp))
- Stop an Appium session that is still starting up when it is stopped. ([#4668](https://github.com/expo/eas-cli/pull/4668) by [@gwdp](https://github.com/gwdp))
  Report temporary-directory cleanup failures when Stop interrupts Appium installation.
- Stop an Argent session that is still starting up when it is stopped. ([#4667](https://github.com/expo/eas-cli/pull/4667) by [@gwdp](https://github.com/gwdp))
- Use the sandbox worker token for sandbox jobs when www provides one, and keep Expo credentials out of the commands of those jobs. ([#4807](https://github.com/expo/eas-cli/pull/4807) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))
- Stop a web-preview session that is still starting up when it is stopped. ([#4669](https://github.com/expo/eas-cli/pull/4669) by [@gwdp](https://github.com/gwdp))

## 27.4.1

### Patch Changes

- Wait for a starting warm Simulator launcher before claiming its session, instead of falling back to a cold start. ([#4810](https://github.com/expo/eas-cli/pull/4810) by [@gwdp](https://github.com/gwdp))

## 27.4.0

### Minor Changes

- Add `eas/start_warm_appium_remote_session`, which runs the Appium session on the warm Simulator, or starts cold. An `appium` claim stops the unused tools first, so WDA does not share the Simulator with the agent-device runner. ([#4735](https://github.com/expo/eas-cli/pull/4735) by [@gwdp](https://github.com/gwdp))
- Add warm iOS session steps (`eas/start_warm_serve_sim_remote_session`, `eas/start_warm_agent_device_session`, `eas/start_warm_argent_remote_session`). They run the existing session on the warm Simulator, or start cold. `eas/start_agent_device_session` also accepts `install_app_path` and `launch_app_identifier`. ([#4723](https://github.com/expo/eas-cli/pull/4723) by [@gwdp](https://github.com/gwdp))
- Update the app version and build number from the final application archive, so the build shows the values the native build resolved. ([#3499](https://github.com/expo/eas-cli/pull/3499) by [@kadikraman](https://github.com/kadikraman))

### Patch Changes

- Upload the final agent-device session artifacts before stopping the daemon, including sessions that reuse a warm Simulator. ([#4750](https://github.com/expo/eas-cli/pull/4750) by [@gwdp](https://github.com/gwdp))
- Add internal helpers that claim the warm Simulator through the launcher and adopt it on the warm serve-sim. Skip the Expo Go install when the warm Simulator already has the same Expo Go version. ([#4724](https://github.com/expo/eas-cli/pull/4724) by [@gwdp](https://github.com/gwdp))
- Recover warm Simulator recordings when their MP4 exists before the shutdown manifest is ready. ([#4789](https://github.com/expo/eas-cli/pull/4789) by [@gwdp](https://github.com/gwdp))

## 27.3.0

### Patch Changes

- Stop warmup in the background for jobs that do not use the warm Simulator, so job setup does not wait for it. Before build-tools boots or clones a Simulator, it waits until the launcher's state file records that cleanup finished, and fails if cleanup does not finish in time. ([#4721](https://github.com/expo/eas-cli/pull/4721) by [@gwdp](https://github.com/gwdp))
- Recover unhealthy device-session tunnels without changing their URLs and block further traffic when shutdown starts, even if ngrok cleanup times out. ([#4526](https://github.com/expo/eas-cli/pull/4526) by [@gwdp](https://github.com/gwdp))
- Stop sending the SSH host when registering an SSH session. ([#4784](https://github.com/expo/eas-cli/pull/4784) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))

## 27.2.0

### Minor Changes

- Use single-device previews when the session already has a valid device ID. ([#4733](https://github.com/expo/eas-cli/pull/4733) by [@gwdp](https://github.com/gwdp))

### Patch Changes

- Explain missing background task identifiers reported by App Store Connect. ([#3465](https://github.com/expo/eas-cli/pull/3465) by [@sjchmiela](https://github.com/sjchmiela))
- Explain App Store Connect NOT_AUTHORIZED responses in the shared API client. ([#3462](https://github.com/expo/eas-cli/pull/3462) by [@sjchmiela](https://github.com/sjchmiela))
- Explain App Store Connect UNEXPECTED_ERROR responses in the shared API client. ([#3467](https://github.com/expo/eas-cli/pull/3467) by [@sjchmiela](https://github.com/sjchmiela))
- Explain missing app icons reported by App Store Connect, including codes 90022 and 90023, while preserving Apple’s validation details. ([#3466](https://github.com/expo/eas-cli/pull/3466) by [@sjchmiela](https://github.com/sjchmiela))
- List failed Google Play commit attempts in order, including network failures, when the outcome is uncertain. ([#4660](https://github.com/expo/eas-cli/pull/4660) by [@sjchmiela](https://github.com/sjchmiela))
- Fix a five-minute cleanup delay when a device session is canceled during startup and its screen recorder fails before connecting. ([#4761](https://github.com/expo/eas-cli/pull/4761) by [@gwdp](https://github.com/gwdp))
- Handle TURN requests for a stopped device session without reporting a warning. ([#4762](https://github.com/expo/eas-cli/pull/4762) by [@gwdp](https://github.com/gwdp))
- Preserve indented and incomplete Xcode compiler errors in formatted build logs, including the final diagnostic when logging stops. ([#4365](https://github.com/expo/eas-cli/pull/4365) by [@sjchmiela](https://github.com/sjchmiela))

## 27.1.0

### Patch Changes

- Explain App Store Connect error 90189 as a duplicate build number. ([#3461](https://github.com/expo/eas-cli/pull/3461) by [@sjchmiela](https://github.com/sjchmiela))
- Put the `NPM_TOKEN` registry credential in the builder's npm user config on EAS Build (`~/.npmrc`, or the file `NPM_CONFIG_USERCONFIG` names), where pnpm 10.34.2+ and 11.5.3+ still expand `${NPM_TOKEN}` (they ignore it in a project-level `.npmrc`). Explain what to change when the project's pnpm version needs a newer Node.js than the build runs, including when eas.json sets `node` or `pnpm`. ([#4729](https://github.com/expo/eas-cli/pull/4729) by [@hSATAC](https://github.com/hSATAC))
- Install `@expo/repack-app` for the `eas/repack` step with npm in a sandbox that sees only `PATH` and its own `HOME`, so the build machine's npm and Yarn configuration cannot break the install, fetch it through the EAS npm cache when the job uses one, and show the installer output in the build log. The step no longer looks the version up separately before installing. When the npm cache fails, the install retries against the public registry like the project install does; the `eas/run_agent` agent CLI install shares the same helper and gains the same retry. ([#4728](https://github.com/expo/eas-cli/pull/4728) by [@hSATAC](https://github.com/hSATAC))

## 27.0.0

### Patch Changes

- Keep the launched app open when an Appium iOS session starts. ([#4699](https://github.com/expo/eas-cli/pull/4699) by [@gwdp](https://github.com/gwdp))
- Run Appium through the prepared Full Disk Access helper when available on macOS. ([#4622](https://github.com/expo/eas-cli/pull/4622) by [@gwdp](https://github.com/gwdp))
- Identify the build or application archive when a download fails, and explain when the archive is no longer available. ([#4703](https://github.com/expo/eas-cli/pull/4703) by [@gwdp](https://github.com/gwdp))
- Run apsd setup in the background without delaying iOS app launch or preview readiness. ([#4706](https://github.com/expo/eas-cli/pull/4706) by [@gwdp](https://github.com/gwdp))
- Handle a device session stopped during startup as normal cleanup instead of reporting a startup error. ([#4716](https://github.com/expo/eas-cli/pull/4716) by [@gwdp](https://github.com/gwdp))
- Support idle timeouts for iOS web-preview-only sessions, resetting the timer when preview input arrives. ([#4731](https://github.com/expo/eas-cli/pull/4731) by [@gwdp](https://github.com/gwdp))

## 26.0.0

### Major Changes

- Remove legacy artifact type exports and route workflow uploads through workflow storage without file-type categories. Preserve workflow uploads and Maestro reports. ([#4719](https://github.com/expo/eas-cli/pull/4719) by [@sjchmiela](https://github.com/sjchmiela))

### Minor Changes

- Stop sandboxes after an optional maximum duration measured from readiness. ([#4702](https://github.com/expo/eas-cli/pull/4702) by [@sjchmiela](https://github.com/sjchmiela))
- Unify signed URL uploading to a single implementation and use it everywhere. ([#4712](https://github.com/expo/eas-cli/pull/4712) by [@AHGIJMKLKKZNPJKQR](https://github.com/AHGIJMKLKKZNPJKQR))

### Patch Changes

- Default Android emulators to 4 GiB of RAM to reduce ADB disconnects during large transfers. Retain the 2 GiB default for API 34 and below outside interactive device sessions, and preserve explicit emulator configuration overrides. ([#4727](https://github.com/expo/eas-cli/pull/4727) by [@sjchmiela](https://github.com/sjchmiela))
- Export `validateAndroidLaunchOptions` and `quoteAndroidShellCommand` from `@expo/eas-build-job`, so Android launch arguments can be checked for NUL characters and length before a simulator session starts, and check them before the emulator boots in agent-device sessions. ([#4696](https://github.com/expo/eas-cli/pull/4696) by [@brentvatne](https://github.com/brentvatne))
- Retry transient failures when reporting that a device run session has started. ([#4680](https://github.com/expo/eas-cli/pull/4680) by [@gwdp](https://github.com/gwdp))
- Retry the build lookup and the archive download of `eas/download_build` on transient failures, and name the failure cause in the build log. ([#4690](https://github.com/expo/eas-cli/pull/4690) by [@hSATAC](https://github.com/hSATAC))
- Stop printing workflow hook parsing messages in build logs: native builds showed them under an "Unknown build phase" group, and custom builds warned about unknown hook keys and hooks on steps that never run. ([#4717](https://github.com/expo/eas-cli/pull/4717) by [@hSATAC](https://github.com/hSATAC))

## 25.3.0

### Minor Changes

- Let serve-sim boot, install and launch Argent iOS sessions. ([#4602](https://github.com/expo/eas-cli/pull/4602) by [@gwdp](https://github.com/gwdp))
- Let serve-sim boot, install and launch Appium iOS sessions. ([#4603](https://github.com/expo/eas-cli/pull/4603) by [@gwdp](https://github.com/gwdp))
- Upload the screen recording session manifest as a JSON artifact alongside each video. ([#4689](https://github.com/expo/eas-cli/pull/4689) by [@gwdp](https://github.com/gwdp))

### Patch Changes

- Quote Android launch arguments and URLs for the device shell in simulator sessions, so values with spaces or shell characters reach `am start` as one argument; pass raw values and remove any shell quoting added as a workaround. ([#4695](https://github.com/expo/eas-cli/pull/4695) by [@brentvatne](https://github.com/brentvatne))
- Wait up to five minutes for Google Play to finish processing an uploaded bundle before giving up on the edit commit. ([#4700](https://github.com/expo/eas-cli/pull/4700) by [@hSATAC](https://github.com/hSATAC))
- Reset the device run session idle timer on iOS Simulator preview input. ([#4691](https://github.com/expo/eas-cli/pull/4691) by [@gwdp](https://github.com/gwdp))
- Forward captured Simulator traffic through the local egress proxy. ([#4598](https://github.com/expo/eas-cli/pull/4598) by [@gwdp](https://github.com/gwdp))

## 25.2.0

### Minor Changes

- Let serve-sim boot, install and launch agent-device iOS sessions with the local-egress guard. ([#4544](https://github.com/expo/eas-cli/pull/4544) by [@gwdp](https://github.com/gwdp))

## 25.1.1

### Patch Changes

- Call www only through the device run session worker API in device run session jobs, and remove their GraphQL fallbacks. ([#4638](https://github.com/expo/eas-cli/pull/4638) by [@szdziedzic](https://github.com/szdziedzic))

## 25.1.0

### Minor Changes

- Pass the `cors_origins` session input to serve-sim and expo-device-hub as `--cors-origin` origins, so a third party page can call the preview host API, for example with `@expo/hub-client`. ([#4657](https://github.com/expo/eas-cli/pull/4657) by [@krystofwoldrich](https://github.com/krystofwoldrich))
- Pass the `frame_ancestors` session input to serve-sim and expo-device-hub as `--frame-ancestor` origins, so a third party can embed the preview host. ([#4655](https://github.com/expo/eas-cli/pull/4655) by [@krystofwoldrich](https://github.com/krystofwoldrich))

### Patch Changes

- Allocate 4 GiB of guest RAM to Android emulators in EAS Simulator sessions. ([#4640](https://github.com/expo/eas-cli/pull/4640) by [@gwdp](https://github.com/gwdp))
- Retry transient Google Play API failures with exponential backoff while keeping uncertain commit results explicit. ([#4629](https://github.com/expo/eas-cli/pull/4629) by [@sjchmiela](https://github.com/sjchmiela))
- Retry Google Play edit commits when an uploaded Android App Bundle is still processing, with bounded retries and progress warnings. ([#4651](https://github.com/expo/eas-cli/pull/4651) by [@sjchmiela](https://github.com/sjchmiela))
- Report Google Play error responses to Sentry so unexplained submission failures can be classified. ([#4652](https://github.com/expo/eas-cli/pull/4652) by [@sjchmiela](https://github.com/sjchmiela))

## 25.0.0

### Minor Changes

- Start `expo-device-hub` for Android simulator sessions with `--require-token` and the website origins, as serve-sim starts for iOS, and report its session token. ([#4578](https://github.com/expo/eas-cli/pull/4578) by [@krystofwoldrich](https://github.com/krystofwoldrich))
- Respect saved sharing preferences for iOS simulator preview sessions. ([#4620](https://github.com/expo/eas-cli/pull/4620) by [@gwdp](https://github.com/gwdp))
- Give agent-device and its simulator preview separate session logs. ([#4585](https://github.com/expo/eas-cli/pull/4585) by [@gwdp](https://github.com/gwdp))
- Give Appium and its simulator preview separate session logs. ([#4586](https://github.com/expo/eas-cli/pull/4586) by [@gwdp](https://github.com/gwdp))
- Give Argent and its simulator preview separate session logs. ([#4587](https://github.com/expo/eas-cli/pull/4587) by [@gwdp](https://github.com/gwdp))
- Let serve-sim start the iOS Simulator for web-preview sessions. ([#4601](https://github.com/expo/eas-cli/pull/4601) by [@gwdp](https://github.com/gwdp))
- Stream simulator preview output into its existing session step. ([#4525](https://github.com/expo/eas-cli/pull/4525) by [@gwdp](https://github.com/gwdp))

### Patch Changes

- Speed up cold iOS Appium sessions by launching preinstalled WebDriverAgent. ([#4618](https://github.com/expo/eas-cli/pull/4618) by [@gwdp](https://github.com/gwdp))
- Call the device run session worker API with the session token when www provides one. ([#4615](https://github.com/expo/eas-cli/pull/4615) by [@szdziedzic](https://github.com/szdziedzic))
- Clarify Google Play submission messages and reject zero Android submission rollouts. ([#4625](https://github.com/expo/eas-cli/pull/4625) by [@sjchmiela](https://github.com/sjchmiela))
