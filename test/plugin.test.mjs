/**
 * Wiring checks for the Host half: run `apply()` against a stub context that
 * reproduces the synchronous `llm/stream` waterfall, and observe what the
 * adapter receives. The stub Session exposes the asynchronous `readEvents()`
 * API of DSH 0.3; one case keeps the older synchronous `snapshotEvents()`.
 *
 * Run with: <node> test/plugin.test.mjs
 */

import assert from 'node:assert/strict'
import { apply, name, inject } from '../index.js'

let failures = 0
async function check(label, run) {
  try {
    await run()
    console.log(`ok   ${label}`)
  } catch (error) {
    failures += 1
    console.log(`FAIL ${label}`)
    console.log(error?.stack ?? String(error))
  }
}

const QUESTIONS = JSON.stringify({ questions: [{ id: 'q', question: 'Proceed?' }] })
const ANSWER = JSON.stringify({ answers: [{ id: 'q', selected: ['Yes'] }] })
const PENDING = JSON.stringify({ pending: true, callId: 'call-a', message: 'No answer batch arrived before the timeout.' })

const EVENTS = [
  { type: 'tool/call', data: { callId: 'call-a', name: 'ask_user_question', arguments: QUESTIONS } },
  { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'call-a' }, toolCallId: 'call-a', content: [{ type: 'text', text: ANSWER }] } } },
]

function item(entry) {
  return { role: 'user', content: [{ type: 'text', text: JSON.stringify(entry, null, 2) }] }
}

const REVIEW_MESSAGES = [
  { role: 'user', content: [{ type: 'text', text: 'ENVIRONMENT\n{"cwd":"C:\\\\w"}' }] },
  item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_question', arguments: QUESTIONS }),
  item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
]

/** Minimal Cordis-shaped stub: one waterfall listener chain plus a stub adapter. */
function harness(options = {}) {
  const state = {
    listeners: [],
    listenerOptions: [],
    adapterCalls: [],
    warnings: [],
    infos: [],
    reads: 0,
    ranges: [],
  }
  const events = options.events ?? EVENTS
  const session = options.session ?? {
    id: 'session-1',
    async readEvents(...args) {
      state.reads += 1
      state.ranges.push(args)
      if (options.sessionReadFails) throw new Error('unreadable session')
      if (args.length >= 2) return events.slice(args[0], args[1])
      return events
    },
  }
  if (options.seqAware && options.session === undefined) {
    Object.defineProperty(session, 'seq', { get: () => events.length })
  }
  const ctx = {
    logger: {
      warn: (...args) => state.warnings.push(args),
      info: (...args) => state.infos.push(args),
    },
    sessions: { get: id => (id === session.id ? session : undefined) },
    on(event, listener, flags) {
      assert.equal(event, 'llm/stream')
      state.listenerOptions.push(flags)
      if (flags?.prepend) state.listeners.unshift(listener)
      else state.listeners.push(listener)
      return () => {}
    },
  }
  const adapterStream = request => {
    state.adapterCalls.push(request)
    return (async function* () {
      yield { type: 'text-delta', index: 0, text: '{"risk":"low","decision":"allow"}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  }
  // Re-entrant `ctx.llm.stream`, mirroring LlmRuntime.streamWithRegistration:
  // the waterfall's innermost `next` always dispatches the adapter with the
  // options that dispatch received.
  ctx.llm = {
    stream(request) {
      if (options.redispatchFails && request.messages.length > REVIEW_MESSAGES.length) {
        throw new Error('re-dispatch unavailable')
      }
      const dispatch = index => {
        const listener = state.listeners[index]
        if (listener === undefined) return adapterStream(request)
        return listener(request, () => dispatch(index + 1))
      }
      return dispatch(0)
    },
  }
  return { ctx, state }
}

async function drain(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

const review = messages => ({
  provider: 'p',
  model: 'm',
  messages,
  purpose: 'auto-review',
  sessionId: 'session-1',
})

await check('declares the row name and required services', () => {
  assert.equal(name, 'auto-review-ask-user-context')
  assert.deepEqual(inject, ['llm', 'sessions'])
})

await check('rewrites the review request so the adapter sees the user answer', async () => {
  const { ctx, state } = harness()
  apply(ctx, {})
  const chunks = await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(chunks.length, 2)
  assert.equal(state.adapterCalls.length, 1, 'the review must be dispatched exactly once')
  const [request] = state.adapterCalls
  assert.equal(request.purpose, 'auto-review')
  assert.equal(request.messages.length, REVIEW_MESSAGES.length + 1)
  assert.equal(request.messages.at(-1), REVIEW_MESSAGES.at(-1))
  const injected = JSON.parse(request.messages[2].content[0].text)
  assert.equal(injected.role, 'user-instruction')
  assert.equal(injected.source.kind, 'user')
  assert.match(injected.content[0].text, /Yes/)
  assert.equal(state.reads, 1, 'the Session log is read exactly once')
})

await check('returns the stream synchronously and defers the Session read to draining', async () => {
  const { ctx, state } = harness()
  apply(ctx)
  const stream = ctx.llm.stream(review(REVIEW_MESSAGES))
  assert.equal(typeof stream?.[Symbol.asyncIterator], 'function', 'a waterfall listener must return an AsyncIterable')
  assert.ok(!(stream instanceof Promise), 'a waterfall listener must not return a Promise')
  assert.equal(state.reads, 0, 'nothing is read before the consumer drains the stream')
  assert.equal(state.adapterCalls.length, 0)
  await drain(stream)
  assert.equal(state.reads, 1)
  assert.equal(state.adapterCalls.length, 1)
})

await check('leaves other model calls untouched', async () => {
  const { ctx, state } = harness()
  apply(ctx)
  await drain(ctx.llm.stream({ provider: 'p', model: 'm', messages: REVIEW_MESSAGES }))
  await drain(ctx.llm.stream({ ...review(REVIEW_MESSAGES), purpose: 'session-title' }))
  assert.equal(state.adapterCalls.length, 2)
  for (const request of state.adapterCalls) assert.equal(request.messages, REVIEW_MESSAGES)
  assert.equal(state.reads, 0)
})

await check('leaves a review for an unknown session untouched', async () => {
  const { ctx, state } = harness()
  apply(ctx)
  await drain(ctx.llm.stream({ ...review(REVIEW_MESSAGES), sessionId: 'other' }))
  assert.equal(state.adapterCalls[0].messages, REVIEW_MESSAGES)
})

await check('falls back to the untouched request when the session cannot be read', async () => {
  const { ctx, state } = harness({ sessionReadFails: true })
  apply(ctx)
  const chunks = await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(chunks.length, 2)
  assert.equal(state.adapterCalls[0].messages, REVIEW_MESSAGES)
})

await check('leaves the request untouched when readEvents returns a non-array', async () => {
  const session = {
    id: 'session-1',
    async readEvents() {
      return 'not an array'
    },
  }
  const { ctx, state } = harness({ session })
  apply(ctx)
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.adapterCalls[0].messages, REVIEW_MESSAGES)
})

await check('falls back to the untouched request when the re-dispatch itself fails', async () => {
  const { ctx, state } = harness({ redispatchFails: true })
  apply(ctx)
  const chunks = await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(chunks.length, 2)
  assert.equal(state.adapterCalls.length, 1)
  assert.equal(state.adapterCalls[0].messages, REVIEW_MESSAGES)
  assert.equal(state.warnings.length, 1, 'the failure is reported once')
})

await check('still works on a host that only exposes the synchronous snapshotEvents()', async () => {
  const session = {
    id: 'session-1',
    snapshotEvents() {
      return EVENTS
    },
  }
  const { ctx, state } = harness({ session })
  apply(ctx)
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.adapterCalls.length, 1)
  assert.equal(state.adapterCalls[0].messages.length, REVIEW_MESSAGES.length + 1)
})

await check('honors a toolNames override from the row config', async () => {
  const events = [
    { type: 'tool/call', data: { callId: 'c', name: 'ask_user_choice', arguments: QUESTIONS } },
    { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'c' }, toolCallId: 'c', content: [{ type: 'text', text: ANSWER }] } } },
  ]
  const { ctx, state } = harness({ events })
  apply(ctx, { toolNames: ['ask_user_choice'] })
  const messages = [
    REVIEW_MESSAGES[0],
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_choice', arguments: QUESTIONS }),
    REVIEW_MESSAGES[2],
  ]
  await drain(ctx.llm.stream(review(messages)))
  assert.equal(state.adapterCalls[0].messages.length, 4)
})

await check('honors a purpose override from the row config', async () => {
  const { ctx, state } = harness()
  apply(ctx, { purpose: 'custom-review' })
  await drain(ctx.llm.stream({ ...review(REVIEW_MESSAGES), purpose: 'custom-review' }))
  assert.equal(state.adapterCalls[0].messages.length, REVIEW_MESSAGES.length + 1)
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.adapterCalls[1].messages, REVIEW_MESSAGES)
})

await check('ignores a review with no recorded answer or grant', async () => {
  const { ctx, state } = harness({ events: [] })
  apply(ctx)
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.adapterCalls[0].messages, REVIEW_MESSAGES)
})

await check('does not treat a timed question timeout as an answer', async () => {
  const events = [
    { type: 'tool/call', data: { callId: 'call-a', name: 'ask_user_question', arguments: QUESTIONS } },
    { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'call-a' }, toolCallId: 'call-a', content: [{ type: 'text', text: PENDING }] } } },
  ]
  const { ctx, state } = harness({ events })
  apply(ctx)
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.adapterCalls[0].messages, REVIEW_MESSAGES)
})

await check('registers a global, prepended waterfall listener', () => {
  const { ctx, state } = harness()
  apply(ctx)
  assert.deepEqual(state.listenerOptions, [{ global: true, prepend: true }])
})

await check('keeps every other wrapper running exactly once per request', async () => {
  const { ctx, state } = harness()
  let other = 0
  ctx.on('llm/stream', (options, next) => {
    other += 1
    return next()
  })
  apply(ctx)
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(other, 1, 'a rewritten review must not double-wrap other listeners')
  assert.equal(state.adapterCalls.length, 1)
  other = 0
  await drain(ctx.llm.stream({ provider: 'p', model: 'm', messages: REVIEW_MESSAGES }))
  assert.equal(other, 1, 'an untouched request keeps its single pass')
})

await check('reads the Session even without a question call so approvals can be found', async () => {
  const messages = [
    REVIEW_MESSAGES[0],
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  const { ctx, state } = harness()
  apply(ctx)
  await drain(ctx.llm.stream(review(messages)))
  assert.equal(state.reads, 1)
  assert.equal(state.adapterCalls[0].messages, messages)
})

await check('adds an allowed-once approval from the audit log to the review', async () => {
  const args = '{"command":"rm probe"}'
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'pwsh', arguments: args } },
    { type: 'approval/asked', data: { id: 'a1', toolName: 'pwsh', callId: 'c1', reason: 'Auto review denied this call' } },
    { type: 'approval/decided', data: { id: 'a1', outcome: 'allowed-once' } },
  ]
  const { ctx, state } = harness({ events })
  apply(ctx)
  const messages = [
    REVIEW_MESSAGES[0],
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: args }),
    REVIEW_MESSAGES[2],
  ]
  await drain(ctx.llm.stream(review(messages)))
  const request = state.adapterCalls[0]
  assert.equal(request.messages.length, messages.length + 1)
  assert.equal(request.messages.at(-1), messages.at(-1))
  const entry = JSON.parse(request.messages[2].content[0].text)
  assert.equal(entry.role, 'user-instruction')
  assert.match(entry.content[0].text, /approved the pwsh call immediately above/)
  assert.match(entry.content[0].text, /allowed once/)
})

await check('does not add a rejected approval', async () => {
  const args = '{"command":"rm probe"}'
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'pwsh', arguments: args } },
    { type: 'approval/asked', data: { id: 'a1', toolName: 'pwsh', callId: 'c1' } },
    { type: 'approval/decided', data: { id: 'a1', outcome: 'rejected' } },
  ]
  const { ctx, state } = harness({ events })
  apply(ctx)
  const messages = [
    REVIEW_MESSAGES[0],
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: args }),
    REVIEW_MESSAGES[2],
  ]
  await drain(ctx.llm.stream(review(messages)))
  assert.equal(state.adapterCalls[0].messages, messages)
})

await check('honors the answers channel switch', async () => {
  const { ctx, state } = harness()
  apply(ctx, { answers: false })
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.adapterCalls[0].messages, REVIEW_MESSAGES)
})

await check('honors the approvals channel switch', async () => {
  const args = '{"command":"rm probe"}'
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'pwsh', arguments: args } },
    { type: 'approval/asked', data: { id: 'a1', toolName: 'pwsh', callId: 'c1', reason: 'Auto review denied this call' } },
    { type: 'approval/decided', data: { id: 'a1', outcome: 'allowed-once' } },
  ]
  const { ctx, state } = harness({ events })
  apply(ctx, { approvals: false })
  const messages = [
    REVIEW_MESSAGES[0],
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: args }),
    REVIEW_MESSAGES[2],
  ]
  await drain(ctx.llm.stream(review(messages)))
  assert.equal(state.adapterCalls[0].messages, messages)
})

await check('keeps the answers channel working when approvals is off', async () => {
  const { ctx, state } = harness()
  apply(ctx, { approvals: false })
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.adapterCalls[0].messages.length, REVIEW_MESSAGES.length + 1)
})

await check('does not read the Session when both channels are off', async () => {
  const { ctx, state } = harness()
  apply(ctx, { answers: false, approvals: false })
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.reads, 0)
  assert.equal(state.adapterCalls[0].messages, REVIEW_MESSAGES)
})

await check('reads the volatile channel switches on each request', async () => {
  let answersOn = false
  const config = {
    answers: { get: () => answersOn },
    approvals: { get: () => true },
  }
  const { ctx, state } = harness()
  apply(ctx, config)
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.adapterCalls[0].messages, REVIEW_MESSAGES)
  answersOn = true
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.adapterCalls[1].messages.length, REVIEW_MESSAGES.length + 1)
})

await check('reads only the newly appended Session range on later reviews', async () => {
  const events = EVENTS.map((event, seq) => ({ ...event, seq }))
  const { ctx, state } = harness({ events, seqAware: true })
  apply(ctx)
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.reads, 1)
  assert.deepEqual(state.ranges[0], [0, 2])
  events.push({ type: 'turn/start', seq: 2, data: { turn: 2 } })
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.reads, 2, 'the second review must not reread the whole log')
  assert.deepEqual(state.ranges[1], [2, 3])
  assert.equal(state.adapterCalls[1].messages.length, REVIEW_MESSAGES.length + 1)
})

await check('logs the final reviewer snapshot only when debug is enabled', async () => {
  const quiet = harness()
  apply(quiet.ctx)
  await drain(quiet.ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(quiet.state.infos.length, 0)

  const { ctx, state } = harness()
  apply(ctx, { debug: true })
  await drain(ctx.llm.stream(review(REVIEW_MESSAGES)))
  assert.equal(state.infos.length, 1)
  const line = state.infos[0][0]
  assert.ok(line.startsWith('[auto-review-ask-user-context] review snapshot: '))
  const snapshot = JSON.parse(line.slice(line.indexOf('{')))
  assert.equal(snapshot.changed, true)
  assert.equal(snapshot.sessionId, 'session-1')
  assert.equal(snapshot.messageCount, REVIEW_MESSAGES.length + 1)
  assert.equal(snapshot.messages.length, REVIEW_MESSAGES.length + 1)
})

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall checks passed')
}
