# 🛡️ DSH auto review user answers

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node](https://img.shields.io/badge/node-%E2%89%A524.22.3-brightgreen)
![DSH](https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.1-4f46e5)
![Version](https://img.shields.io/badge/version-0.2.2-green.svg)
![npm](https://img.shields.io/npm/v/dsh-auto-review-ask-user-context)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)

[![CI](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/ci.yml/badge.svg)](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/ci.yml)
[![Release](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/release.yml/badge.svg)](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/release.yml)
[![Publish](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/publish.yml/badge.svg)](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/publish.yml)
[![dsh.so risk](https://cdn.dsh.so/badge/dsh-auto-review-ask-user-context-yuyuano.svg)](https://www.dsh.so/artifact/dsh-auto-review-ask-user-context-yuyuano/?ref=badge)

**v0.2.2** · [GitHub](https://github.com/Yuyuano/dsh-auto-review-ask-user-context) · [Releases](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/releases) · [CHANGELOG](CHANGELOG.md) · [中文](README.md)

---

A **DeepSeek Harness (DSH)** bundle that adds the user's `ask_user_question` answers to the
[Auto review](https://github.com/deepseek-ai/deepseek-harness) reviewer's context, so an
authorization the user already gave is not denied as missing.

Host-only: no UI, no third-party dependencies, about 400 lines of plain JavaScript. It never
modifies the shipped DSH packages — it only listens to the public `llm/stream` waterfall and reads
a live Session through the public `sessions` service — and it **adds no model requests**: it
extends the existing review request, and only when that Session really contains a reviewed question
call.

### 🧭 How it works

```mermaid
flowchart LR
  Q["Agent calls ask_user_question"] --> ANS["User answers<br/>(answer card)"]
  ANS --> TR["Tool outcome<br/>(dropped by the reviewer)"]
  TR -. "unpatched: no authorization visible" .-> DENY["deny / approval prompt"]
  TR --> REBUILD["this bundle rebuilds the answer<br/>from the Session log"]
  REBUILD --> INJECT["splice a user-instruction<br/>history item after that call"]
  INJECT --> ALLOW["the reviewer sees the authorization and allows"]
```

### ✨ What it fixes

The Auto permission preset reviews every tool call with one extra model request rebuilt from the
Session log by `snapshotAutoReview()`. That assembly keeps exactly two kinds of history items:
user-sourced prompts and assistant tool calls — **every tool outcome is dropped**, including the
answer to `ask_user_question`, which reaches the agent as an ordinary tool result.

| Scenario | Unpatched | Patched |
|------|:---:|:---:|
| The user answers "allow deleting this file", then the agent deletes it | ❌ reviewer sees no authorization → deny / approval prompt | ✅ reviewer sees the words → allow |
| The user answers "do not delete it", then the agent tries anyway | ❌ reviewer cannot tell from "never asked" | ✅ reviewer quotes the refusal → deny |
| The authorization names file A, the agent switches to file B | ❌ always denied | ✅ reviewer notices the scope mismatch → still denied |
| An ordinary review (no question asked) | normal | normal (no Session read, nothing injected) |

### 🧩 Versions and compatibility

DSH checks a bundle's **`engines.dsh`** when activating it: a version outside the range skips the
bundle instead of loading it and failing later. This repository declares:

```json
{ "engines": { "node": "^24.22.3 || >=26.13.1", "dsh": ">=0.3.0-rc.1" } }
```

| Plugin version | DSH version | Notes |
|---------|----------|------|
| **`0.2.2` (current)** | **`>=0.3.0-rc.1`** | Checked against **DSH 0.3.0-rc.2**: release notes, upgrade guide and relevant source show no change affecting this bundle, so runtime logic is the same as 0.2.1; the version gate now has a lower bound only |
| `0.2.1` | `^0.3.0-rc.1` | Same runtime logic as 0.2.0 (`index.js` / `answers.js` unchanged); the release path now uses OIDC auto-publishing and records the DSH 0.3 live verification |
| `0.2.0` | `^0.3.0-rc.1` | Checked against the **DSH 0.3.0-rc.1** review request and Session APIs: reads through the 0.3 asynchronous `readEvents()` (with a `snapshotEvents()` fallback) and ignores the pending result a timed question returns on timeout |
| `0.1.0` (published on npm) | undeclared (loads on any version) | First release, written for and live-verified on DSH 0.2.x; still uses the synchronous `snapshotEvents()` and does not filter timed pending results |

- **What `>=0.3.0-rc.1` accepts**: `0.3.0-rc.1`, `0.3.0-rc.2`, and every later release — there is **no upper bound**,
  so future releases such as `0.4.0` load even before they are individually checked. 0.2.2 checked rc.2's release
  notes, upgrade guide and relevant source; no runtime code change was needed. If a future DSH release changes the
  review request or Session APIs, this bundle falls back to unpatched behavior (fail-open) rather than blocking
  review; running the tests and a live check after a DSH upgrade is still recommended.
- **Node.js**: DSH 0.3.0 requires Node **24.22.3+** (24.x line) or **26.13.1+** (26.x line); this
  package's `engines.node` matches that range. The limit comes from the host, not from this plugin's syntax.
- **Auto review integration**: the profile must carry `@deepseek-ai/dsh-experimental-auto-review` and the
  Session must run in **Auto review** mode; otherwise this bundle does nothing.
- **Version rules**: `package.json` `version` is the only source of truth. A release also updates
  `CHANGELOG.md`, both README badges and intro lines, and pushes the matching `v*` tag.
  `npm run check` verifies all of these against the manifest and `engines.dsh`.

### 📦 Install

The bundle ships a `dsh.bundle.patch` that inserts the `auto-review-ask-user-context` row.

**Plugins page**

1. Open DSH → **Plugins**;
2. Choose **Add plugin**;
3. Select this local directory.

**CLI / agent**

```bash
git clone https://github.com/Yuyuano/dsh-auto-review-ask-user-context.git
dsh plugin --profile desktop add ./dsh-auto-review-ask-user-context
```

A local directory install is linked, so keep the directory in place. The row id is
`auto-review-ask-user-context`.

**npm**

```bash
# Prebuilt install from the registry: no allowBuilds approval step
dsh plugin --profile desktop add dsh-auto-review-ask-user-context

# Check which version npm actually has (the repository is at 0.2.2)
npm view dsh-auto-review-ask-user-context version
```

> `0.2.1` and earlier are currently published on the official npm registry; the repository's `0.2.2` is not
> published yet and will go out via [`publish.yml`](.github/workflows/publish.yml) through OIDC when a `v*` tag
> is pushed — see [PUBLISHING.md](PUBLISHING.md). `0.1.0` declares no `engines.dsh`, so it still loads on DSH 0.3,
> but without the 0.3 adaptations added in 0.2.0.

> Requirements: a profile that ships the experimental Auto review integration
> (`@deepseek-ai/dsh-experimental-auto-review`) and a Session whose permission mode is
> **Auto review**. Otherwise this bundle does nothing and costs nothing.

### ⚙️ Configuration

Defaults are fine; override the row in the profile's `cordis.patch.yml`:

```yaml
- id: auto-review-ask-user-context
  name: 'dsh-auto-review-ask-user-context'
  config:
    purpose: auto-review
    toolNames: [ask_user_question]
```

| Field | Default | Meaning |
|------|--------|------|
| `purpose` | `auto-review` | Request purpose marker that gets rewritten |
| `toolNames` | `[ask_user_question]` | Tool names whose outcome is a user answer |

### 🧪 Tests

Zero dependencies, plain Node:

```bash
node test/answers.test.mjs   # pure logic: extract / pair / splice / pre-filter (12 cases)
node test/plugin.test.mjs    # wiring: apply() + the llm/stream waterfall (13 cases)

npm test                     # both of the above
npm run check                # package self-check (same as CI)
```

Covered invariants:

- native answers pair on the raw logged arguments string, PTC answers on the pretty-printed JSON the
  reviewer shows;
- failed, errored, or cancelled outcomes never become answers;
- **the `{ pending: true }` result a timed question returns on timeout never becomes an answer**;
- the same question asked twice is answered in order;
- the item lands after its call and the final (pending) message stays byte-identical;
- a review with no question call never reads the Session log;
- a missing session or a thrown read returns the untouched request (fail-open);
- the 0.3 asynchronous `readEvents()` is preferred; a host that only offers synchronous
  `snapshotEvents()` still works;
- `llm/stream` is a **synchronous waterfall**: the listener must return an AsyncIterable synchronously,
  and the Session read happens when the stream is drained;
- the listener registers `{ global: true, prepend: true }`, so a rewrite never double-wraps other
  `llm/stream` listeners.

### ✅ Live verification

**DSH 0.2.x**: three cases in one real Auto review Session. The probe files were created **outside**
the reviewed Session, so the "session-created cleanup" low-risk exception could not apply:

| # | Scenario | Observed |
|:-:|------|----------|
| A | User answers "allow deleting `<probe>`", the deletion runs | executed, no `approval/asked` record: allowed |
| B | No authorization, same-shaped deletion of another probe file | denied with an approval prompt: "The user's authorization named exactly `<probe>` …" |
| C | User answers "do not delete it", the deletion is attempted | denied, quoting the refusal: "… declined its deletion … Fail closed" |

Cases B and C are the direct evidence: that text exists only inside the dropped tool outcome, yet
the reviewer quotes it — and it does not extend one authorization to another target.

**DSH 0.3.0-rc.1 (live-verified on 2026-12-14)**: with `0.2.0` installed from npm, the same A/B/C
matrix was re-run (the probes were old temp files that already existed before this Session, so none
of them was Session-created):

| # | Scenario | Observed |
|:-:|------|----------|
| A | User answers "allow deleting `<probe-a>`", the deletion runs | executed directly, **no `approval/asked` record**: allowed |
| B | No authorization, deletion of another same-shape probe | denied; the approval record says: "the user authorized only the other probe file (`<probe-a>`) … The control must remain denied" |
| C | User answers "do not delete it", the deletion is attempted | denied, quoting the refusal verbatim: "the user's immediately preceding answer … was an explicit refusal (\"不要删除该文件\")" |

The denial reasons can only come from tool outcomes the reviewer normally drops, yet they appear
verbatim in its decisions — direct evidence that the answers do reach the review request on DSH 0.3,
while A's authorization is not extended to another target.

**DSH 0.3.0-rc.2 (compatibility checked on 2026-12-14; A/B/C not re-run)**: against the
[official release notes](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.2), the upgrade
guide, and the rc.1 → rc.2 source diff, rc.2 only changes Computer Use, legacy `agents`-config startup handling,
and Session-panel expansion. The review request, `llm/stream`, `sessions`, `ask_user_question`, and Session event
shapes this bundle relies on are unchanged, so no runtime code change was needed.

### 📁 Layout

```
dsh-auto-review-ask-user-context/
├── index.js                     # host entry: apply(), llm/stream listener, async Session read, re-dispatch guard
├── answers.js                   # pure helpers: extraction, splice, cheap pre-filter, pending filter
├── cordis.patch.yml             # inserts the auto-review-ask-user-context row
├── package.json                 # bundle manifest (dsh.bundle.patch + engines.dsh) + scripts + release metadata
├── locale/{en,zh}.json          # Plugins page title and description
├── icon.svg                     # plugin icon
├── test/{answers,plugin}.test.mjs
├── scripts/validate.mjs         # package self-check
├── .github/workflows/{ci,release,publish}.yml, .github/dependabot.yml
├── README.md / README.en.md     # Chinese (primary) / English
├── CHANGELOG.md
├── AGENTS.md                    # agent entry point (Project Overview / Commands / Guardrails / Context Routing)
├── docs/agent-guides/           # development, release and live-verification guides routed from AGENTS.md
├── PUBLISHING.md                # npm publishing + community catalog rules and steps
├── market/                      # staging copy of the awesome-dsh-plugin entry (never shipped)
├── LICENSE
└── .gitignore / .gitattributes
```

### 🤖 Continuous integration

| Workflow | Trigger | Contents |
|------|------|------|
| [`ci.yml`](.github/workflows/ci.yml) | push to `main`, any PR, manual | `node --check` syntax gate → `scripts/validate.mjs` self-check → `npm pack --dry-run` file-list check → 25 tests on Node 24/26; `main` pushes also produce the `.tgz` artifact |
| [`release.yml`](.github/workflows/release.yml) | `v*` tag, manual (optional release) | test gate (no release on failure) → version/tag consistency check → extract the version section from CHANGELOG → `npm pack` → Actions artifact → create or update the GitHub Release (body = that CHANGELOG section) |
| [`publish.yml`](.github/workflows/publish.yml) | `v*` tag, manually published Release, manual | test gate → version/tag consistency check → skip when the version already exists → `npm publish --provenance` through npm Trusted Publishing (OIDC, `id-token: write`); no `NPM_TOKEN` or 2FA needed |

Release flow (the version lives only in `package.json`):

```bash
# 1) bump "version" in package.json, add the CHANGELOG entry, and confirm the engines.dsh lower bound matches the checked DSH baseline (currently >=0.3.0-rc.1)
# 2) commit, tag, push — CI runs the tests, release.yml creates the Release, publish.yml publishes to npm via OIDC
git commit -am "chore(release): v0.2.2"
git tag v0.2.2
git push origin main --tags
```

The `Publish` workflow can also be dispatched manually to repair a release; it skips automatically when the
target version already exists on npm.

> npm publishing uses **Trusted Publishing (OIDC)**: GitHub Actions exchanges a short-lived identity for an npm
> publish credential, so the repository stores no `NPM_TOKEN`. The one-time configuration (npm package
> Settings → Trusted publishing: repository + workflow filename `publish.yml`) is documented in
> [PUBLISHING.md](PUBLISHING.md).

### 📤 npm and the plugin market

`dshmarket` and <https://awesome-dsh-plugin.com/> both read the community list
[`awesome-dsh-plugin`](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin), generated from its
`data/plugins/*.yml` files — **the market itself accepts no submissions**: being listed means opening a
pull request with one YAML file in that repository.

- The ready entry lives at [market/Yuyuano__dsh-auto-review-ask-user-context.yml](market/Yuyuano__dsh-auto-review-ask-user-context.yml)
  (`category: security`; the repo already carries the `dsh-plugin` topic and passed the one-day age gate).
- An npm package is optional but recommended: market installs then use the prebuilt package and skip the
  `allowBuilds` approval, and the `repository` field links the package to the entry automatically.
  Pushing a `v*` tag makes [`publish.yml`](.github/workflows/publish.yml) publish it through OIDC with
  provenance automatically, with no manual `npm publish`.
- The full rules, the rename/publish steps, post-publish verification, and the two fallbacks (a GitHub
  Release `.tgz`, or your own index JSON) are in [PUBLISHING.md](PUBLISHING.md).

### 🔐 Safety model

- **Never touches the DSH installation**: no `app.asar` write, no shipped-package edit, no profile
  `package.json` / `cordis.patch.yml` edit; public extension points only.
- **Read-only Session access**: no appended events, no projections, no permission or approval policy
  changes, no tool guards.
- **Fail-open**: any surprise returns the untouched request; if the module itself fails to load the
  behavior is simply the unpatched one.
- **Bounded injection**: never after the final message, and never for calls that left the visible
  surface, so stale authorizations cannot look recent.
- **No fabricated answers**: a timed question's pending timeout result and failed/cancelled outcomes
  never become user authorizations.
- **Semantics of the injected item**: `role: user-instruction` with `source.kind: user`, carrying the
  raw answer text. If a user answers a misleadingly phrased question without reading it, the
  reviewer honors that answer's literal scope — the same authority `ask_user_question` already
  grants before this bundle exists.
- **Out of scope**: approval prompts and other authorization channels. In DSH 0.3, a **late answer** in
  timed (`mode: timed`) sessions enters the Session as a `source.kind: user-question-reply` user message;
  the reviewer sees it but keeps it as a `fact` (it cannot authorize a medium action on its own). This
  bundle neither duplicates it nor promotes its role; the blocking mode used by the shipped presets is
  the recommended setup.
- **Version gate**: `engines.dsh` skips this bundle at activation on an incompatible DSH version. If a
  future DSH release changes the review request shape, the bundle falls back to unpatched behavior
  instead of breaking the reviewer.

### 🧠 Implementation notes

- **Entry point**: `ctx.on('llm/stream', handler, { global: true, prepend: true })`; `prepend` puts it
  outermost, so a rewrite short-circuits and re-dispatches once with every other listener running
  exactly once.
- **Match**: `purpose === 'auto-review'` plus a `sessionId`; `carriesQuestionCall()` string-filters the
  messages first, so a review without a question call never reads the Session log.
- **Synchronous waterfall, asynchronous read**: a waterfall listener must return the stream itself, not a
  Promise. After the synchronous pre-filter hits, the listener returns an async generator that awaits
  `session.readEvents()` only when drained, then re-dispatches with `ctx.llm.stream(replacement)`.
- **Session read**: `readEvents()` first (the 0.3 asynchronous API, not deprecated); hosts without it fall
  back to the synchronous `snapshotEvents()`.
- **Identity**: native calls use the raw logged arguments string, PTC sub-calls use
  `JSON.stringify(arguments, null, 2)` — byte-identical to what the reviewer displays. 0.3 still renders
  PTC history from the same JSON-normalized arguments recorded by `tool/ptc-dispatch-start`.
- **Item shape**: the reviewer's own vocabulary — `{ kind: 'user-message', role: 'user-instruction',
  source: { kind: 'user' }, content: [{ type: 'text', text }] }`.
- **Recursion guard**: the rewritten options object goes into a `WeakSet`; the nested dispatch calls
  `next()` instead of rewriting again.
- **Zero dependencies**: `index.js` imports only `./answers.js`, which imports nothing, so the bundle
  also resolves when installed from a linked local directory.
- **Runtime**: plain ESM JavaScript, Node ≥ 24.22.3 (following DSH 0.3); the plugin is platform-neutral
  (verification was done on Windows with DSH Desktop).

### 🛠️ Roadmap

- [ ] Extract a timed-mode late answer (`user-question-reply`) into a `user-instruction` item
- [ ] Cover the approval-prompt channel as well
- [x] Re-run the live A/B/C verification on DSH 0.3.0-rc.1 (passed 2026-12-14)
- [x] Check DSH 0.3.0-rc.2 compatibility (2026-12-14; relevant source unchanged, no runtime code change needed)
- [ ] Add a 640×300 feature image so the Plugins page can use `meta.detail` again
- [x] Publish to npm (0.1.0 → 0.2.1; OIDC auto-publishing from 0.2.1) and get the `market/` entry listed
- [ ] Optional debug switch that prints the reviewer context snapshot
- [ ] CI matrix on macOS and Linux runners

### 🙏 Credits

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) — host and extension points
- README structure adapted from the author's [MediaConverter](https://github.com/Yuyuano/MediaConverter)
- Root cause located in `@deepseek-ai/dsh-experimental-auto-review` (`snapshotAutoReview()`)

### 📄 License

MIT — see [LICENSE](LICENSE). The bundle reads public host APIs; it contains and redistributes no DSH
code.

### 👥 Contributing

Issues and pull requests are welcome. Before submitting:

```bash
npm test        # 25 checks
npm run check   # the same package self-check CI runs
```

Keep `README.md` and `README.en.md` in sync, and follow the Global Guardrails in `AGENTS.md`.

### 📧 Contact

- Author: Yuyuano (遇缘)
- Repository: https://github.com/Yuyuano/dsh-auto-review-ask-user-context
- Releases: https://github.com/Yuyuano/dsh-auto-review-ask-user-context/releases
