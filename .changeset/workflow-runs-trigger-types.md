---
'eas-cli': minor
---

Add missing trigger types to `eas workflow:runs` and `eas workflow:view`: Expo, EAS Submit, App Store Connect, Sentry, and Observe runs no longer show as `Other`, and the trigger of every GitHub run is now the event, pull request number, and label name instead of the git ref and commit hash, which both commands now show separately (`gitRef` and `gitCommitHash` in `workflow:runs --json`).
