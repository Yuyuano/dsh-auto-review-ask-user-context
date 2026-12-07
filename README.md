# dsh-auto-review-ask-user-context

English | [中文](README.zh.md)

A DeepSeek Harness (DSH) bundle that adds the user's `ask_user_question` answers to the
[Auto review](https://github.com/deepseek-ai/deepseek-harness) reviewer's context, so an
authorization the user already gave is not denied as missing.

- Host-only bundle: no UI, no dependencies, ~200 lines of plain JavaScript.
- Never modifies the shipped DSH packages: it only listens to a public event and reads a live
  Session through a public service.
- Adds no model requests; it extends an existing review request only when that Session really
  contains a reviewed question call.

## The problem

DSH's experimental Auto permission preset reviews every tool call with one extra model request.
That request is rebuilt from the Session log by `snapshotAutoReview()`, which keeps exactly two
kinds of history items: user-sourced prompts and assistant tool calls. **Every tool outcome is
dropped** — including the answer to `ask_user_question`, which reaches the agent as an ordinary
tool result.

The reviewer's fixed policy allows a medium-risk action only when a current user instruction
explicitly authorizes the action, target, and scope, and treats historical tool calls as facts
that cannot authorize anything. With the answer missing, the reviewer can only deny, and under
the `ask` approval policy that denial surfaces as an approval prompt: the "false block" users
hit after legitimately answering "yes, go ahead".

## What it does

1. Listens to the `llm/stream` waterfall and only touches requests whose `purpose` is
   `auto-review`; every other model call passes through untouched.
2. Reads the Session log for that request's `sessionId` and pairs each answered question call
   with its recorded answer, for both native calls and `run_code` (PTC) sub-calls. Failed and
   cancelled calls never become answers.
3. Splices one history item after each reviewed question call, in the reviewer's own vocabulary
   (`kind: user-message`, `role: user-instruction`, `source.kind: user`), whose text is the raw
   answer from the answer UI. A non-empty `selected`/`custom` is the user's instruction; an empty
   `selected` with no `custom` states that the user skipped the question.
4. Re-dispatches the rewritten request once, with a marker on the replacement so the waterfall
   cannot rewrite itself again.

The main conversation, the Session log, tool outcomes, and token accounting are untouched: only
the review request gains those few history items. Nothing is inserted after the final message
(the reviewer defines it as the pending call), and calls that already left the visible surface
(for example after compaction) are ignored, so stale authorizations never look recent.

## Requirements

- A DSH profile that ships the experimental Auto review integration
  (`@deepseek-ai/dsh-experimental-auto-review`), and a Session whose permission mode is
  **Auto review**. Otherwise this bundle does nothing at all.
- The plugin patches only the `ask_user_question` authorization channel. Approval prompts and
  other authorization channels are out of scope.

## Install

From the Plugins page: **Plugins** → **Add plugin** → select this directory.

Or from an agent/CLI that can manage the profile:

```sh
dsh plugin --profile desktop add /path/to/dsh-auto-review-ask-user-context
```

The bundle declares `dsh.bundle.patch`, which inserts the `auto-review-ask-user-context` row. A
local directory install is linked, so keep this directory in place.

## Configuration

Optional; the defaults work. Override the row in the profile's `cordis.patch.yml`:

```yaml
- id: auto-review-ask-user-context
  name: '@local/dsh-auto-review-ask-user-context'
  config:
    purpose: auto-review
    toolNames: [ask_user_question]
```

| Field | Default | Meaning |
|---|---|---|
| `purpose` | `auto-review` | Request purpose marker that gets rewritten |
| `toolNames` | `[ask_user_question]` | Tool names whose outcome is a user answer |

## Verification

Unit checks (20 cases, no dependencies):

```sh
node test/answers.test.mjs
node test/plugin.test.mjs
```

End-to-end, in one live Auto review Session, with a probe file created **outside** the Session so
no "session-created" exception applies:

| Case | Observed |
|---|---|
| User answers "allow deleting `<probe>`", then the deletion is attempted | Executed, no `approval/asked` record: the reviewer allowed it |
| Same-shaped deletion of an unauthorized probe file | Denied: "The user's authorization named exactly `<probe>` … Irreversible deletion of an unauthorized pre-existing file is denied" |
| User answers "do not delete it", then the deletion is attempted | Denied, quoting the refusal: "the user's most recent instruction on exactly that target declined its deletion … Fail closed" |

The second and third rows are the direct evidence that the answer reaches the reviewer: that
answer text exists only inside the dropped tool outcome, yet the reviewer quotes it verbatim — and
it does not extend one authorization to another target.

## Safety notes and limitations

- The injected item carries `user-instruction` authority, which is the point of the patch. If a
  user answers a misleadingly phrased question without reading it, the reviewer will honor that
  answer's literal scope. The authority is the same as what `ask_user_question` already grants.
- The reviewer still decides on its own merits; the patch supplies facts, not verdicts.
- If the review request shape changes in a future DSH release, the bundle falls back to the
  untouched request — the unpatched behavior — instead of breaking the reviewer.
- A timed (`mode: timed`) late answer already enters the Session as a user message, so the
  reviewer sees it on its own; this bundle never duplicates it.
- Disabling or removing the bundle requires no migration: the next review simply looks like it did
  before installation.

## Layout

| Path | Role |
|---|---|
| `index.js` | Host entry: `apply()`, the `llm/stream` listener, the re-dispatch guard |
| `answers.js` | Pure helpers: answer extraction, history-item splice, cheap pre-filter |
| `cordis.patch.yml` | Inserts the `auto-review-ask-user-context` row |
| `locale/` | Plugin title and description (`en`, `zh`) |
| `icon.svg` | Plugin icon |
| `test/` | Focused checks for both halves (not part of the runtime) |
| `AGENTS.md` | Working contract for agents editing this repository |

## Uninstall

Remove the bundle from the Plugins page, or ask an agent to call
`plugin_manager` `remove_bundle` with `@local/dsh-auto-review-ask-user-context`.

## License

MIT — see [LICENSE](LICENSE).
