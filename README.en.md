# 🛡️ DSH auto review user answers

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)
![DSH](https://img.shields.io/badge/DSH-plugin-4f46e5)
![npm](https://img.shields.io/npm/v/dsh-auto-review-ask-user-context)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)

[![CI](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/ci.yml/badge.svg)](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/ci.yml)
[![Release](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/release.yml/badge.svg)](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/actions/workflows/release.yml)

**v0.1.0** · [GitHub](https://github.com/Yuyuano/dsh-auto-review-ask-user-context) · [Releases](https://github.com/Yuyuano/dsh-auto-review-ask-user-context/releases) · [CHANGELOG](CHANGELOG.md) · [中文](README.md)

---

A **DeepSeek Harness (DSH)** bundle that adds the user's `ask_user_question` answers to the
[Auto review](https://github.com/deepseek-ai/deepseek-harness) reviewer's context, so an
authorization the user already gave is not denied as missing.

Host-only: no UI, no third-party dependencies, about 200 lines of plain JavaScript. It never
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

**npm (published 0.1.0)**

```bash
# Prebuilt install from the registry: no allowBuilds approval step
dsh plugin --profile desktop add dsh-auto-review-ask-user-context

# Or check the version first
npm view dsh-auto-review-ask-user-context version
```

> Published on the official npm registry (`0.1.0`), already mirrored by npmmirror; see
> [PUBLISHING.md](PUBLISHING.md) for details and later releases.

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
node test/answers.test.mjs   # pure logic: extract / pair / splice / pre-filter (10 cases)
node test/plugin.test.mjs    # wiring: apply() + the llm/stream waterfall (10 cases)

npm test                     # both of the above
npm run check                # package self-check (same as CI)
```

Covered invariants:

- native answers pair on the raw logged arguments string, PTC answers on the pretty-printed JSON the
  reviewer shows;
- failed, errored, or cancelled outcomes never become answers;
- the same question asked twice is answered in order;
- the item lands after its call and the final (pending) message stays byte-identical;
- a review with no question call never reads the Session log;
- a missing session or a thrown read returns the untouched request (fail-open);
- the listener registers `{ global: true, prepend: true }`, so a rewrite never double-wraps other
  `llm/stream` listeners.

### ✅ Live verification

Three cases in one real Auto review Session. The probe files were created **outside** the reviewed
Session, so the "session-created cleanup" low-risk exception could not apply:

| # | Scenario | Observed |
|:-:|------|----------|
| A | User answers "allow deleting `<probe>`", the deletion runs | executed, no `approval/asked` record: allowed |
| B | No authorization, same-shaped deletion of another probe file | denied with an approval prompt: "The user's authorization named exactly `<probe>` …" |
| C | User answers "do not delete it", the deletion is attempted | denied, quoting the refusal: "… declined its deletion … Fail closed" |

Cases B and C are the direct evidence: that text exists only inside the dropped tool outcome, yet
the reviewer quotes it — and it does not extend one authorization to another target.

### 📁 Layout

```
dsh-auto-review-ask-user-context/
├── index.js                     # host entry: apply(), llm/stream listener, re-dispatch guard
├── answers.js                   # pure helpers: extraction, splice, cheap pre-filter
├── cordis.patch.yml             # inserts the auto-review-ask-user-context row
├── package.json                 # bundle manifest (dsh.bundle.patch) + scripts + release metadata
├── locale/{en,zh}.json          # Plugins page title and description
├── icon.svg                     # plugin icon
├── test/{answers,plugin}.test.mjs
├── scripts/validate.mjs         # package self-check
├── .github/workflows/{ci,release}.yml, .github/dependabot.yml
├── README.md / README.en.md     # Chinese (primary) / English
├── CHANGELOG.md
├── AGENTS.md                    # working contract for agents editing this repository
├── LICENSE
└── .gitignore / .gitattributes
```

### 🤖 Continuous integration

| Workflow | Trigger | Contents |
|------|------|------|
| [`ci.yml`](.github/workflows/ci.yml) | push to `main`, any PR, manual | `node --check` syntax gate → `scripts/validate.mjs` self-check → `npm pack --dry-run` file-list check → 20 tests on Node 20/22/24; `main` pushes also produce the `.tgz` artifact |
| [`release.yml`](.github/workflows/release.yml) | `v*` tag, manual (optional release) | test gate (no release on failure) → version/tag consistency check → `npm pack` → Actions artifact → create or update the GitHub Release asset |

Release flow (the version lives only in `package.json`):

```bash
git commit -am "chore(release): v0.2.0"
git tag v0.2.0
git push origin main --tags
```

### 📤 npm and the plugin market

`dshmarket` and <https://awesome-dsh-plugin.com/> both read the community list
[`awesome-dsh-plugin`](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin), generated from its
`data/plugins/*.yml` files — **the market itself accepts no submissions**: being listed means opening a
pull request with one YAML file in that repository.

- The ready entry lives at [market/Yuyuano__dsh-auto-review-ask-user-context.yml](market/Yuyuano__dsh-auto-review-ask-user-context.yml)
  (`category: security`; the repo already carries the `dsh-plugin` topic and must be one day old before submitting).
- An npm package is optional but recommended: market installs then use the prebuilt package and skip the
  `allowBuilds` approval, and the `repository` field links the package to the entry automatically.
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
- **Semantics of the injected item**: `role: user-instruction` with `source.kind: user`, carrying the
  raw answer text. If a user answers a misleadingly phrased question without reading it, the
  reviewer honors that answer's literal scope — the same authority `ask_user_question` already
  grants before this bundle exists.
- **Out of scope**: approval prompts and other authorization channels; timed (`mode: timed`) late
  answers already enter the Session as user messages and are never duplicated.
- **Version fragility**: if a future DSH release changes the review request shape, the bundle falls
  back to unpatched behavior instead of breaking the reviewer.

### 🧠 Implementation notes

- **Entry point**: `ctx.on('llm/stream', handler, { global: true, prepend: true })`; `prepend` puts it
  outermost, so a rewrite short-circuits and re-dispatches once with every other listener running
  exactly once.
- **Match**: `purpose === 'auto-review'` plus a `sessionId`; `carriesQuestionCall()` string-filters the
  messages first, so a review without a question call never reads the Session log.
- **Identity**: native calls use the raw logged arguments string, PTC sub-calls use
  `JSON.stringify(arguments, null, 2)` — byte-identical to what the reviewer displays.
- **Item shape**: the reviewer's own vocabulary — `{ kind: 'user-message', role: 'user-instruction',
  source: { kind: 'user' }, content: [{ type: 'text', text }] }`.
- **Recursion guard**: the rewritten options object goes into a `WeakSet`; the nested dispatch calls
  `next()` instead of rewriting again.
- **Zero dependencies**: `index.js` imports only `./answers.js`, which imports nothing, so the bundle
  also resolves when installed from a linked local directory.
- **Runtime**: plain ESM JavaScript, Node ≥ 20; the plugin is platform-neutral (verification was done
  on Windows with DSH Desktop).

### 🛠️ Roadmap

- [ ] Cover the approval-prompt channel as well
- [ ] Add a 640×300 feature image so the Plugins page can use `meta.detail` again
- [ ] Publish to npm / a DSH plugin market for `dsh plugin add <name>`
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
npm test        # 20 checks
npm run check   # the same package self-check CI runs
```

Keep `README.md` and `README.en.md` in sync, and keep the five golden rules in `AGENTS.md` intact.

### 📧 Contact

- Author: Yuyuano (遇缘)
- Repository: https://github.com/Yuyuano/dsh-auto-review-ask-user-context
- Releases: https://github.com/Yuyuano/dsh-auto-review-ask-user-context/releases
