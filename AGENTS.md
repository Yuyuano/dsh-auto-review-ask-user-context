# AGENTS.md

Working contract for agents (and humans) changing this repository.

## What this repository is

A single DeepSeek Harness bundle, `dsh-auto-review-ask-user-context`. It rewrites exactly
one thing: the model request that DSH's experimental Auto review sends before a tool call, so the
reviewer sees the user's answers to `ask_user_question`. Everything else — the main conversation,
the Session log, tool outcomes, permissions, the shipped DSH packages — must stay as it was.

## Golden rules

1. **Never modify the DSH installation.** Not `app.asar`, not `node_modules`, not the profile's
   `package.json` or `cordis.patch.yml`, not any shipped package's `lib/`. The bundle may only use
   public extension points: the `llm/stream` waterfall and the `sessions` service.
2. **No runtime dependencies and no imports of shipped packages.** `index.js` imports only
   `./answers.js`; `answers.js` imports nothing. This keeps the bundle working when it is installed
   from a linked local directory, where bare `@deepseek-ai/*` specifiers may not resolve.
3. **Fail open.** Any unexpected condition must return the original request untouched
   (`next()`), never break the review path. A review that cannot be repaired is exactly the
   unpatched behavior.
4. **Read, never write, Session state.** No appended events, no projections, no permission changes,
   no `ctx.tools` guards, no approval policy changes.
5. **Never inject after the final message.** Auto review defines the last message as the pending
   call; a user item after it breaks the reviewer's protocol.

## Layout

| Path | Role |
|---|---|
| `index.js` | Host entry: `apply()`, the synchronous `llm/stream` pre-filter, the lazy async Session read, the `WeakSet` re-dispatch guard |
| `answers.js` | Pure helpers: `collectAnswers`, `injectAnswers`, `carriesQuestionCall`, `callKey`, `isPendingOutcome` |
| `cordis.patch.yml` | Inserts the `auto-review-ask-user-context` row |
| `locale/en.json`, `locale/zh.json` | `meta.title` and `meta.description` for the Plugins page |
| `icon.svg` | Plugin icon |
| `test/answers.test.mjs`, `test/plugin.test.mjs` | Focused checks, no test framework |
| `scripts/validate.mjs` | Dependency-free package self-check (manifest, version declarations, patch, locale, icon, imports, hygiene) |
| `.github/workflows/ci.yml` | Syntax gate → self-check → pack-list check → test matrix (Node 24/26, the DSH 0.3 runtime lines) |
| `.github/workflows/release.yml` | `v*` tag → test gate → version/tag check → extract the version section from `CHANGELOG.md` → `npm pack` → GitHub Release asset (release body = that section) |
| `.github/workflows/publish.yml` | `v*` tag / published Release / manual → test gate → version/tag check → skip if already published → `npm publish` through npm Trusted Publishing (OIDC, no `NPM_TOKEN`) |
| `README.md` | Chinese documentation, the primary one (badges, sections, tables) |
| `README.en.md` | English mirror of the same structure |
| `CHANGELOG.md` | Version history; every version bump gets an entry |
| `PUBLISHING.md` | Community catalog + npm publishing rules, verified against the upstream repositories |
| `market/` | Staging copy of the catalog entry submitted to `awesome-dsh-plugin`; never shipped in the npm package |

## Commands

```sh
npm test        # both test files
npm run check   # scripts/validate.mjs — the same package self-check CI runs
npm run pack:dry
```

`npm test` and `npm run check` must both pass before any commit that touches `index.js`,
`answers.js`, `package.json`, `cordis.patch.yml`, a locale file, or `icon.svg`. There is no build
step: the bundle is plain ESM JavaScript.

## Invariants the tests protect

- A native `ask_user_question` answer is keyed by its raw logged arguments string.
- A PTC answer is keyed by the pretty-printed JSON of its logged arguments (that is what the
  reviewer shows).
- Failed, errored, or cancelled outcomes never become answers.
- Identical questions asked twice are answered in order.
- The answer item lands after the reviewed call and the final message stays last and byte-identical.
- A review with no question call in it never reads the Session log.
- A missing session, a thrown read, or a failed re-dispatch returns the untouched request.
- `readEvents()` is preferred over the deprecated synchronous `snapshotEvents()`; hosts without it still work.
- A timed question's `{ pending: true }` timeout result never becomes an answer.
- The listener is registered `{ global: true, prepend: true }` so a rewrite does not double-wrap
  other `llm/stream` listeners.

## Changing behavior

1. Update `answers.js` / `index.js`, then the tests.
2. Update `README.md` **and** `README.en.md`; they must stay consistent, including the badge block,
   the feature table, the verification table, and the roadmap.
3. Keep `package.json`'s `files` list in sync with every shipped file; `.github/workflows/ci.yml`
   rejects an unexpected packed file list.
4. **One name, three places.** `package.json` `name`, the `cordis.patch.yml` row `name:`, and the
   profile dependency must stay identical; the package is published to npm under that name, so never
   reintroduce `private: true`, an `@local/` prefix, or a name that disagrees with the row. See
   [PUBLISHING.md](PUBLISHING.md).
5. Do not add a `meta.detail` document to `locale/*.json` unless it contains exactly one feature
   image; `scripts/validate.mjs` rejects anything else and the Plugins page falls back to
   `README.md`.
6. **Version declarations are verified, not aspirational.** `engines.dsh` names the DSH range the
   bundle was actually checked against; re-read the installed DSH sources (review request shape,
   Session API, question outcomes) before widening it. A release updates `package.json` `version`,
   `CHANGELOG.md`, both README version badges and intro lines, and the `v*` tag together —
   `npm run check` enforces that agreement.

## Releasing

The version lives only in `package.json`; the tag must match it (`v<version>`), otherwise
`release.yml` and `publish.yml` fail on purpose. `engines.dsh` is bumped only in the same change that
re-verifies the bundle against the new DSH release.

```sh
# 1) bump "version" in package.json and add a CHANGELOG.md entry
# 2) commit, tag, push
git commit -am "chore(release): v0.2.1"
git tag v0.2.1
git push origin main --tags
```

Pushing the tag runs both workflows: `release.yml` runs the test gate, packs the bundle, uploads the
artifact, and creates or updates the GitHub Release with the `.tgz` attached and the release body
taken from that version's `CHANGELOG.md` section; `publish.yml` runs the same test gate and publishes
the package to npm with `npm publish --provenance` through npm Trusted Publishing (OIDC). Do not add
an `NPM_TOKEN` secret or a manual `npm publish` step: the npm package is configured to trust exactly
this repository and the `publish.yml` workflow filename. A manual `Release` run without
`make_release` only produces the Actions artifact; a manual `Publish` run is for repairing a release
and skips when the version already exists on npm.

## Live verification

A behavior change to the review request can only be proven in a real Auto review Session:

> A change that only touches the Session read path still needs this re-run on the current DSH
> release before claiming live verification. Source review plus unit tests are the fallback, and
> they must be described as such.

1. Pick a probe file that already exists **and was not created by the Session being reviewed**
   (a Session-created object is low risk under the reviewer's cleanup exception and proves
   nothing). Ask the user to create it; do not create it yourself.
2. The user selects **Auto review** in the composer. Do not change their permission mode yourself.
3. Ask the user for authorization with `ask_user_question`, then attempt the medium-risk action.
   A correct patch means the reviewer allows it with no `approval/asked` record.
4. Control: attempt the same action on a second, unauthorized probe file. It must still be denied —
   and the denial reason should quote the user's answer, which is the evidence that the injected
   item reached the reviewer.
5. Repeat with a refusal ("do not delete it") and confirm the reviewer denies while quoting it.

Never leave probe artifacts behind, and never delete a user file without a fresh authorization.

## Style

Plain ESM JavaScript, no semicolons, two-space indent, single quotes, JSDoc on exported functions
and on non-obvious internals. Prefer small pure functions in `answers.js` over logic in the
listener. Comments explain *why* (mechanism, contract, failure mode), not *what*. Workflow files use
Chinese comments and step names, matching the author's other repositories; README sections use emoji
headings and tables, `README.md` (Chinese) is primary and `README.en.md` mirrors it.

## Security hygiene

This repository is public. Do not commit home-directory paths, Session ids, credentials, logs, or
reviewer transcripts containing personal data; sanitize examples as `<probe>` or `<session-id>`.
`scripts/validate.mjs` scans the repository for those patterns and fails the build.
