# EAS CLI repository

Lerna + Yarn workspaces monorepo for `eas-cli`, its configuration and build libraries, and the private build worker. Scripts and dependencies live in each `package.json`.

Scoped guides closer to the code:

- `packages/eas-cli/CLAUDE.md`, `packages/eas-json/CLAUDE.md`, `packages/worker/CLAUDE.md`, `packages/eas-build-cache-provider/CLAUDE.md`
- `packages/eas-cli/src/commands/metadata/CLAUDE.md` — read before editing `packages/eas-cli/src/metadata/apple/config/` or `packages/eas-cli/schema/metadata-0.json` (drift between reader, writer, and schema breaks `metadata:push`; writer tests catch it).

## Customer privacy

<!-- Keep in sync with Customer privacy in AGENTS.md -->

Never name or identify an Expo customer anywhere in this repository or on GitHub. This applies to code, comments, tests and fixtures, docs, changesets, commit messages, branch names, and PR titles, descriptions, and comments.

- Do not include customer, company, or app names; Expo account or project names (for example `@account/project` slugs or `expo.dev/accounts/...` URLs); usernames or emails; account, project, build, job, or session IDs from production; bundle identifiers or Android package names; or target and extension names from a customer's app.
- Describe affected customers in general terms, such as "one app", "4 apps", or "a customer reported". Counts, dates, and error messages are fine when they cannot identify the customer together.
- In tests and examples, use invented placeholders, such as `MyApp.app`, `com.example.app`, `@example/my-app`, and `NotificationServiceExtension`.
- Prefer a minimal reproduction with invented names and IDs over production logs. If you need a log excerpt, include only the lines you need, and check that the remaining details cannot identify the customer together (for example, a rare error message, dates, counts, and an extension name).
- Before you push, check every commit you push (`git log -p origin/main..HEAD`), not only the final diff. A name that you remove in a later commit stays in the history. Also check the branch name and the PR title, description, comments, and attachments.

## Where work belongs

- `packages/eas-cli`: CLI commands (`EasCommand` + `ContextOptions` in `src/commandUtils/EasCommand.ts`) and API calls. It does not depend on `@expo/build-tools`; it builds and dispatches jobs executed by `local-build-plugin` or `worker`. `packages/eas-cli/src/worker/` is EAS Hosting (`eas deploy`), not the build worker.
- `packages/eas-json`: `eas.json` JSON5 parsing and strict Joi validation (`allowUnknown: false`). Add new config keys to the schema rather than validating them only in a command. Adding an `eas.json` build option typically spans `eas-json`, `eas-build-job`, `eas-cli`, and `build-tools`.
- `packages/eas-build-job`: job types shared across the CLI, build tools, worker, and EAS servers.
- `packages/build-tools`: build execution. Traditional builds run through `BuildContext` and `runBuildPhase`; custom and generic jobs use `CustomBuildContext` (`ExternalBuildContextProvider`) to drive the `packages/steps` workflow engine. Built-in step functions and function groups register in `packages/build-tools/src/steps/easFunctions.ts` and `packages/build-tools/src/steps/easFunctionGroups.ts`; build error detection lives under `packages/build-tools/src/buildErrors/`.
- `packages/local-build-plugin` runs `build-tools` on developer machines; `packages/worker` runs it on EAS build VMs and pods. `packages/simulator-launcher` and `packages/vm-tools` support macOS simulator and VM startup/cleanup.
- Build hooks and artifacts: `packages/build-tools/src/utils/hooks.ts` defines the `eas-build-*` npm hooks, and Android/iOS builders (`packages/build-tools/src/builders/`) run `runBuilderWithHooksAsync` for the on-success/error/complete hooks; job `hooks` are a separate steps-based system (`src/common/jobHooks.ts`). Artifacts upload through both `BuildContext.uploadArtifact` and the `eas/upload_artifact` step.
- Package licenses differ: `eas-cli`, `@expo/eas-json`, `@expo/eas-build-job`, and `eas-build-cache-provider` are MIT; `create-eas-build-function` is BSD-3-Clause; `build-tools`, `steps`, `local-build-plugin`, `simulator-launcher`, `vm-tools`, and the supporting build libraries are BUSL-1.1 (`LICENSE-BUSL`); `worker` is private. Check `license` in each `package.json` before moving or copying code between packages.

## Which code actually runs

- Two CLI entry points: root `bin/run` symlinks to `packages/eas-cli/bin/dev` (oclif dev mode from `src/`), while `yarn eas` and `packages/eas-cli/bin/run` load compiled `packages/eas-cli/build/` (and handle the `simulator:exec` fast path before oclif dispatch). Workspace dependencies always load compiled `build/` or `dist/` (no tsconfig `paths`), so rebuild changed workspace packages (`yarn build`, `yarn start`, or `yarn run -T lerna run build --scope <package-name> --include-dependencies`, e.g. `@expo/build-tools`) before validating or typechecking consumers.
- Local builds: `eas build --local` invokes the published `eas-cli-local-build-plugin` from npm via `npx` unless `EAS_LOCAL_BUILD_PLUGIN_PATH` points to this checkout's `bin/eas-cli-local-build-plugin` (symlink to `packages/local-build-plugin/bin/run`, which runs compiled `packages/local-build-plugin/dist/main.js`, so build first). To inspect a local build, set `EAS_LOCAL_BUILD_SKIP_CLEANUP=1` and a fresh, empty `EAS_LOCAL_BUILD_WORKINGDIR` (a non-empty directory fails startup); `EAS_LOCAL_BUILD_ARTIFACTS_DIR` changes where outputs are written. See `packages/local-build-plugin/src/config.ts`.
- `EAS_BUILD_RUNNER`: `worker` sets `eas-build` and `local-build-plugin` sets `local-build-plugin`. `build-tools` treats any value other than `eas-build` (including unset in unit tests) as local (`BuildContext.isLocal`), so local and test runs can take different paths than cloud builds.
- Worker deployment vs npm releases: a push to `main` matching the paths in `.github/workflows/worker.yml` packages workspace source from that commit (`packages/worker/package.sh`), deploys to staging, runs system tests, and promotes to production (`.github/workflows/build-and-deploy-worker.yml`) — independent of npm releases. On macOS worker VMs with warmup files, `packages/worker/src/warmSimulator.ts` runs `@expo/simulator-launcher@latest stop` (unless `EAS_USE_WARM_SIMULATOR=1`), not local workspace code.
- Cloud build CLI version: build servers read `cli-versions.json` on `main` to select the installed `eas-cli` version (`RELEASING.md`).

## Local development and testing

- Use the Node version in `mise.toml` and the Yarn version in `package.json` (`packageManager`).
- `EXPO_STAGING=1` and `EXPO_LOCAL=1` switch both the API URL and the session store (`~/.expo-staging` / `~/.expo-local`; default `~/.expo` is shared with Expo CLI). `EXPO_STAGING` wins if both are set. `EAS_NO_VCS=1` uses `NoVcsClient` for running outside a git repo.
- GraphQL codegen: in `packages/eas-cli`, `yarn generate-graphql-code` rewrites `src/graphql/generated.ts` and `graphql.schema.json` using `GRAPHQL_SCHEMA_URL` or `/graphql` on the selected Expo API; `yarn verify-graphql-code` regenerates both files and fails if `generated.ts` is stale against an unchanged schema, or builds `eas-cli` and exits 0 if the remote schema changed (leaving updated files in the checkout). In `packages/build-tools`, run `yarn gql` explicitly to regenerate the schema and types (Yarn 4 does not implicitly run custom `prebuild`/`prewatch` hooks); it reads from production unless `API_SERVER_URL` is set.
- New-project templates: `packages/eas-cli/src/commandUtils/new/templates` is copied to `build/` during build; edit source templates rather than `build/` copies. Exception: `packages/eas-cli/src/commandUtils/new/templates/AGENTS.md` is guidance for generated Expo apps (not this repo) and is overwritten from `expo/llm-configs` during `prepack` (`yarn sync-agent-templates`); edit it upstream.
- Testing traps: run focused tests inside the package, for example `cd packages/eas-cli && yarn test src/project/__tests__/projectUtils.test.ts`; from the root, forward Jest flags with `yarn run -T lerna run test -- <flags>`. Test matching differs per package and a test file with the wrong pattern is not collected: `steps` matches only `**/__tests__/*-test.ts`, most build packages match `*.test.ts` (`build-tools` unit tests also match `*.test.ios.ts` on macOS), `eas-cli` and `eas-json` match both, `worker` uses `__unit__/*.test.ts` and `__integration__/*.test.ts`, and `build-tools` integration tests live in `__integration-tests__/`. In `build-tools` and `worker`, `yarn test` runs unit tests only (integration and ffmpeg suites have separate scripts).
- Root checks matching CI: `yarn typecheck` (Lerna), `yarn lint` (`oxlint`), `yarn fmt:check` (`oxfmt`), and `yarn actionlint`. Before committing, format modified files with `yarn exec oxfmt <files>` (or `yarn fmt` repo-wide).

## Compatibility, PRs, and releases

- EAS servers also produce and consume `@expo/eas-build-job` types. Coordinate breaking changes with the EAS Build maintainers and deploy server support before merging code that relies on them.
- CI fails every PR without a changeset file (including root/doc-only PRs) unless the PR has the `no changelog` label or is from Dependabot. Never edit `CHANGELOG.md`; CI rejects it even with `no changelog`. All JS workspaces are in `.changeset/config.json`'s `fixed` group and share one version (highest changeset bump wins); `packages/expo-cocoapods-proxy` is a Ruby gem versioned separately. See `.changeset/README.md` and `RELEASING.md`.
- Follow `.github/PULL_REQUEST_TEMPLATE`. Commit subjects start with the affected package in brackets, such as `[steps] Add a build step`; avoid conventional-commit prefixes such as `feat:` or `chore:`.
