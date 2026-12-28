# AGENTS.md

Follow [CLAUDE.md](./CLAUDE.md) when working in this repository. Before committing, run `yarn exec oxfmt <files>` on modified files (or `yarn fmt` repo-wide).

## Customer privacy

<!-- Keep in sync with Customer privacy in CLAUDE.md -->

Never name or identify an Expo customer anywhere in this repository or on GitHub. This applies to code, comments, tests and fixtures, docs, changesets, commit messages, branch names, and PR titles, descriptions, and comments.

- Do not include customer, company, or app names; Expo account or project names (for example `@account/project` slugs or `expo.dev/accounts/...` URLs); usernames or emails; account, project, build, job, or session IDs from production; bundle identifiers or Android package names; or target and extension names from a customer's app.
- Describe affected customers in general terms, such as "one app", "4 apps", or "a customer reported". Counts, dates, and error messages are fine when they cannot identify the customer together.
- In tests and examples, use invented placeholders, such as `MyApp.app`, `com.example.app`, `@example/my-app`, and `NotificationServiceExtension`.
- Prefer a minimal reproduction with invented names and IDs over production logs. If you need a log excerpt, include only the lines you need, and check that the remaining details cannot identify the customer together (for example, a rare error message, dates, counts, and an extension name).
- Before you push, check every commit you push (`git log -p origin/main..HEAD`), not only the final diff. A name that you remove in a later commit stays in the history. Also check the branch name and the PR title, description, comments, and attachments.
