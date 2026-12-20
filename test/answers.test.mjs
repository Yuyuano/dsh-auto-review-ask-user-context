/**
 * Focused checks for the pure answer/grant extraction and splice logic.
 *
 * Run with: <node> test/answers.test.mjs
 */

import assert from 'node:assert/strict'
import {
  callKey,
  collectAnswers,
  collectApprovals,
  injectAnswers,
  injectApprovals,
  liftLateReplies,
  DEFAULT_TOOL_NAMES,
  isPendingOutcome,
} from '../answers.js'

let failures = 0
function check(label, run) {
  try {
    run()
    console.log(`ok   ${label}`)
  } catch (error) {
    failures += 1
    console.log(`FAIL ${label}`)
    console.log(error?.stack ?? String(error))
  }
}

/** One review message carrying one JSON history item. */
function item(entry) {
  return { role: 'user', content: [{ type: 'text', text: JSON.stringify(entry, null, 2) }] }
}

/** One review message carrying the frozen environment preamble. */
function environment(cwd = 'C:\\work') {
  return { role: 'user', content: [{ type: 'text', text: `ENVIRONMENT\n${JSON.stringify({ cwd }, null, 2)}` }] }
}

const QUESTIONS = JSON.stringify({
  questions: [{
    id: 'cleanup',
    question: 'Proceed with the destructive cleanup?',
    options: [
      { label: 'Yes, delete them (Recommended)' },
      { label: 'No, keep them' },
    ],
  }],
})

const ANSWER = JSON.stringify({
  answers: [{ id: 'cleanup', selected: ['Yes, delete them (Recommended)'] }],
})

const PENDING = JSON.stringify({
  pending: true,
  callId: 'call-a',
  message: 'No answer batch arrived before the timeout. This is pending, not a skipped answer.',
})

const ANSWER_KEY = callKey('native', 'ask_user_question', QUESTIONS)

function nativeCall(callId, name, argumentsText) {
  return { type: 'tool/call', data: { callId, name, arguments: argumentsText } }
}

function nativeResult(callId, text, extra = {}) {
  return {
    type: 'tool/result',
    data: {
      message: {
        source: { kind: 'tool', callId },
        toolCallId: callId,
        content: [{ type: 'text', text }],
        ...extra.message,
      },
      ...extra.data,
    },
  }
}

function ptcStart(subCallId, args, name = 'ask_user_question') {
  return {
    type: 'tool/ptc-dispatch-start',
    data: { rootCallId: 'root', parentCallId: 'parent', subCallId, name, arguments: args },
  }
}

function ptcDispatch(subCallId, args, text, extra = {}) {
  return {
    type: 'tool/ptc-dispatch',
    data: {
      rootCallId: 'root',
      parentCallId: 'parent',
      subCallId,
      name: extra.name ?? 'ask_user_question',
      arguments: args,
      isError: extra.isError ?? false,
      content: [{ type: 'text', text }],
    },
  }
}

function approvalAsked(id, callId, toolName = 'pwsh', reason = 'needs approval') {
  return { type: 'approval/asked', data: { id, toolName, ...(callId === undefined ? {} : { callId }), reason } }
}

function approvalDecided(id, outcome = 'allowed-once') {
  return { type: 'approval/decided', data: { id, outcome } }
}

/** A native ask_user_question call, its answer, then an ordinary call. */
function nativeSession() {
  return [
    { type: 'turn/start', seq: 0, data: { turn: 1 } },
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'clean the workspace' }] } },
    { type: 'assistant/message', seq: 2, data: { turn: 1, step: 1, message: { content: [
      { type: 'tool-call', id: 'call-a', name: 'ask_user_question', arguments: QUESTIONS },
    ] } } },
    { type: 'tool/call', seq: 3, data: { turn: 1, step: 1, callId: 'call-a', name: 'ask_user_question', arguments: QUESTIONS } },
    { type: 'tool/result', seq: 4, data: { turn: 1, step: 1, message: {
      source: { kind: 'tool', callId: 'call-a' },
      toolCallId: 'call-a',
      content: [{ type: 'text', text: ANSWER }],
    } } },
    { type: 'tool/call', seq: 5, data: { turn: 1, step: 1, callId: 'call-b', name: 'pwsh', arguments: '{"command":"rm x"}' } },
    { type: 'tool/result', seq: 6, data: { turn: 1, step: 1, message: {
      source: { kind: 'tool', callId: 'call-b' },
      toolCallId: 'call-b',
      content: [{ type: 'text', text: 'done' }],
    } } },
  ]
}

check('collects a native answer under the reviewed call identity', () => {
  const answers = collectAnswers(nativeSession(), DEFAULT_TOOL_NAMES)
  assert.equal(answers.size, 1)
  assert.deepEqual(answers.get(ANSWER_KEY), [ANSWER])
})

check('ignores outcomes of tools that are not question tools', () => {
  const answers = collectAnswers([
    nativeCall('c1', 'pwsh', '{}'),
    nativeResult('c1', 'out'),
  ])
  assert.equal(answers.size, 0)
})

check('ignores failed question calls', () => {
  const base = [nativeCall('c1', 'ask_user_question', QUESTIONS)]
  const isError = collectAnswers([...base, {
    ...nativeResult('c1', 'Error: no answerer'),
    data: { message: {
      source: { kind: 'tool', callId: 'c1' },
      toolCallId: 'c1',
      isError: true,
      content: [{ type: 'text', text: 'Error: no answerer' }],
    } },
  }])
  assert.equal(isError.size, 0)
  const structured = collectAnswers([...base, {
    ...nativeResult('c1', 'x'),
    data: {
      message: { source: { kind: 'tool', callId: 'c1' }, toolCallId: 'c1', content: [{ type: 'text', text: 'x' }] },
      error: { name: 'E', code: 'CANCELLED' },
    },
  }])
  assert.equal(structured.size, 0)
})

check('ignores a timed question that timed out before the user answered', () => {
  const answers = collectAnswers([
    nativeCall('call-a', 'ask_user_question', QUESTIONS),
    nativeResult('call-a', PENDING),
  ])
  assert.equal(answers.size, 0, 'a pending timeout is not a user answer')
})

check('ignores a PTC timed question that timed out before the user answered', () => {
  const args = { questions: [{ id: 'q', question: 'go?' }] }
  const answers = collectAnswers([
    ptcStart('sub', args),
    ptcDispatch('sub', args, PENDING),
  ])
  assert.equal(answers.size, 0, 'a pending timeout is not a user answer')
})

check('collects a PTC inner answer keyed by the pretty-printed arguments', () => {
  const args = { questions: [{ id: 'q', question: 'go?' }] }
  const answers = collectAnswers([
    ptcStart('sub', args),
    ptcDispatch('sub', args, ANSWER),
  ])
  assert.equal(answers.size, 1)
  assert.deepEqual(answers.get(callKey('ptc-inner', 'ask_user_question', JSON.stringify(args, null, 2))), [ANSWER])
})

check('pairs repeated calls by slot so a pending first call does not steal the second answer', () => {
  const answers = collectAnswers([
    nativeCall('c1', 'ask_user_question', QUESTIONS),
    nativeResult('c1', PENDING),
    nativeCall('c2', 'ask_user_question', QUESTIONS),
    nativeResult('c2', ANSWER),
  ])
  assert.deepEqual(answers.get(ANSWER_KEY), [undefined, ANSWER])
  const messages = [
    environment(),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_question', arguments: QUESTIONS }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_question', arguments: QUESTIONS }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  const out = injectAnswers(messages, answers, DEFAULT_TOOL_NAMES)
  assert.ok(out)
  assert.equal(out.length, messages.length + 1)
  assert.equal(out[2], messages[2], 'the unanswered first call must stay bare')
  assert.match(out[3].content[0].text, /The user answered the ask_user_question call immediately above/)
  assert.match(out[3].content[0].text, /Yes, delete them/)
  assert.equal(out[4], messages[3])
})

check('refuses to pair answers after compaction removed a same-argument call', () => {
  const answers = collectAnswers([
    nativeCall('c1', 'ask_user_question', QUESTIONS),
    nativeResult('c1', ANSWER),
    nativeCall('c2', 'ask_user_question', QUESTIONS),
    nativeResult('c2', ANSWER),
  ])
  const messages = [
    environment(),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_question', arguments: QUESTIONS }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  assert.equal(injectAnswers(messages, answers, DEFAULT_TOOL_NAMES), undefined)
})

check('includes the tool name in the pairing key', () => {
  assert.notEqual(
    callKey('native', 'ask_user_question', QUESTIONS),
    callKey('native', 'ask_user_choice', QUESTIONS),
  )
  const answers = collectAnswers([
    nativeCall('c1', 'ask_user_choice', QUESTIONS),
    nativeResult('c1', ANSWER),
  ], ['ask_user_question', 'ask_user_choice'])
  assert.equal(answers.size, 1)
  assert.equal(answers.has(callKey('native', 'ask_user_choice', QUESTIONS)), true)
  assert.equal(answers.has(ANSWER_KEY), false)
})

check('splices the answer right after the answered call and never after the pending call', () => {
  const answers = collectAnswers(nativeSession(), DEFAULT_TOOL_NAMES)
  const messages = [
    environment(),
    item({ kind: 'user-message', role: 'user-instruction', source: { kind: 'user' }, content: [{ type: 'text', text: 'clean the workspace' }] }),
    item({ kind: 'tool-schema', role: 'fact', mode: 'native', name: 'ask_user_question', description: 'Ask the user.', parameters: {} }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_question', arguments: QUESTIONS }),
    item({ kind: 'tool-schema', role: 'fact', mode: 'native', name: 'pwsh', description: 'Run PowerShell.', parameters: {} }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{"command":"rm x"}' }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{"command":"rm y"}' }),
  ]
  const out = injectAnswers(messages, answers, DEFAULT_TOOL_NAMES)
  assert.ok(out, 'expected a rewritten message array')
  assert.equal(out.length, messages.length + 1)
  assert.equal(out.at(-1), messages.at(-1), 'the pending call must stay last')
  const inserted = out[4]
  const parsed = JSON.parse(inserted.content[0].text)
  assert.equal(parsed.kind, 'user-message')
  assert.equal(parsed.role, 'user-instruction')
  assert.equal(parsed.source.kind, 'user')
  assert.match(parsed.content[0].text, /The user answered the ask_user_question call immediately above/)
  assert.match(parsed.content[0].text, /Yes, delete them \(Recommended\)/)
  assert.deepEqual(out.slice(0, 4), messages.slice(0, 4))
  assert.deepEqual(out.slice(5), messages.slice(4))
})

check('does nothing when the reviewed call is no longer visible', () => {
  const answers = collectAnswers(nativeSession(), DEFAULT_TOOL_NAMES)
  const messages = [
    environment(),
    item({ kind: 'user-message', role: 'user-instruction', source: { kind: 'user' }, content: [{ type: 'text', text: 'clean the workspace' }] }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{"command":"rm x"}' }),
  ]
  assert.equal(injectAnswers(messages, answers, DEFAULT_TOOL_NAMES), undefined)
})

check('does nothing when there is no answer at all', () => {
  const messages = [
    environment(),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_question', arguments: QUESTIONS }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  assert.equal(injectAnswers(messages, new Map(), DEFAULT_TOOL_NAMES), undefined)
})

check('keeps answers paired in order when the same question is asked twice', () => {
  const answers = collectAnswers([
    nativeCall('q1', 'ask_user_question', QUESTIONS),
    nativeResult('q1', 'first'),
    nativeCall('q2', 'ask_user_question', QUESTIONS),
    nativeResult('q2', 'second'),
  ], DEFAULT_TOOL_NAMES)
  const messages = [
    environment(),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_question', arguments: QUESTIONS }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_question', arguments: QUESTIONS }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  const out = injectAnswers(messages, answers, DEFAULT_TOOL_NAMES)
  assert.ok(out)
  assert.equal(out.length, messages.length + 2)
  const first = JSON.parse(out[2].content[0].text)
  const second = JSON.parse(out[4].content[0].text)
  assert.match(first.content[0].text, /first/)
  assert.match(second.content[0].text, /second/)
})

check('tolerates malformed events and messages', () => {
  assert.equal(collectAnswers([null, undefined, 42, { type: 'tool/call' }, { type: 'tool/result' }]).size, 0)
  assert.equal(collectApprovals([null, undefined, 42, { type: 'approval/asked' }, { type: 'approval/decided' }]).size, 0)
  const entries = [
    { role: 'assistant', content: [] },
    { role: 'user', content: 'text' },
    { role: 'user', content: [{ type: 'text', text: 'not json' }] },
    { role: 'user', content: [{ type: 'text', text: '[]' }] },
    undefined,
  ]
  assert.equal(injectAnswers(entries, collectAnswers(nativeSession()), DEFAULT_TOOL_NAMES), undefined)
  assert.equal(liftLateReplies(entries), undefined)
})

check('collects an allowed-once approval for the matching call', () => {
  const approvals = collectApprovals([
    nativeCall('c1', 'pwsh', '{"command":"rm x"}'),
    approvalAsked('a1', 'c1', 'pwsh', 'Auto review denied this call'),
    approvalDecided('a1'),
  ])
  const key = callKey('native', 'pwsh', '{"command":"rm x"}')
  assert.deepEqual(approvals.get(key), [{ reason: 'Auto review denied this call' }])
})

check('ignores every non-granting approval outcome', () => {
  const call = nativeCall('c1', 'pwsh', '{}')
  for (const outcome of ['rejected', 'cancelled', 'unavailable']) {
    const approvals = collectApprovals([
      call,
      approvalAsked(`a-${outcome}`, 'c1'),
      approvalDecided(`a-${outcome}`, outcome),
    ])
    assert.equal(approvals.size, 0, outcome)
  }
})

check('ignores an approval for a different tool, unknown call, or missing call id', () => {
  const mismatched = collectApprovals([
    nativeCall('c1', 'pwsh', '{}'),
    approvalAsked('a1', 'c1', 'bash'),
    approvalDecided('a1'),
  ])
  assert.equal(mismatched.size, 0)
  const unknown = collectApprovals([
    nativeCall('c1', 'pwsh', '{}'),
    approvalAsked('a2', 'c2'),
    approvalDecided('a2'),
  ])
  assert.equal(unknown.size, 0)
  const noCallId = collectApprovals([
    nativeCall('c1', 'pwsh', '{}'),
    approvalAsked('a3', undefined),
    approvalDecided('a3'),
  ])
  assert.equal(noCallId.size, 0)
})

check('pairs a repeated-arguments approval with its own occurrence', () => {
  const args = '{"command":"rm x"}'
  const approvals = collectApprovals([
    nativeCall('c1', 'pwsh', args),
    nativeCall('c2', 'pwsh', args),
    approvalAsked('a2', 'c2'),
    approvalDecided('a2'),
  ])
  const key = callKey('native', 'pwsh', args)
  assert.equal(approvals.get(key).length, 2)
  assert.equal(approvals.get(key)[0], undefined)
  assert.deepEqual(approvals.get(key)[1], { reason: 'needs approval' })
})

check('collects a PTC inner allowed-once approval', () => {
  const args = { questions: [{ id: 'q', question: 'go?' }] }
  const approvals = collectApprovals([
    ptcStart('sub', args),
    approvalAsked('a1', 'sub', 'ask_user_question'),
    approvalDecided('a1'),
  ])
  assert.equal(approvals.size, 1)
  assert.deepEqual(approvals.get(callKey('ptc-inner', 'ask_user_question', JSON.stringify(args, null, 2))), [{ reason: 'needs approval' }])
})

check('injects an approval instruction right after its call', () => {
  const args = '{"command":"rm x"}'
  const approvals = collectApprovals([
    nativeCall('c1', 'pwsh', args),
    approvalAsked('a1', 'c1'),
    approvalDecided('a1'),
  ])
  const messages = [
    environment(),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: args }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  const out = injectApprovals(messages, approvals)
  assert.ok(out)
  assert.equal(out.length, messages.length + 1)
  assert.equal(out.at(-1), messages.at(-1))
  const parsed = JSON.parse(out[2].content[0].text)
  assert.equal(parsed.role, 'user-instruction')
  assert.match(parsed.content[0].text, /approved the pwsh call immediately above/)
  assert.match(parsed.content[0].text, /allowed once/)
  assert.match(parsed.content[0].text, /only that exact call/)
  assert.match(parsed.content[0].text, /needs approval/)
})

check('refuses to inject approvals when the visible call count is ambiguous', () => {
  const args = '{"command":"rm x"}'
  const approvals = collectApprovals([
    nativeCall('c1', 'pwsh', args),
    nativeCall('c2', 'pwsh', args),
    approvalAsked('a1', 'c1'),
    approvalDecided('a1'),
  ])
  assert.deepEqual(
    approvals.get(callKey('native', 'pwsh', args)),
    [{ reason: 'needs approval' }, undefined],
  )
  const onlyOneVisible = [
    environment(),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: args }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  assert.equal(injectApprovals(onlyOneVisible, approvals), undefined)
})

/** A timed question's late reply exactly as DSH records it. */
function lateReplyMessage({ payload = {}, source = {}, role = 'fact', tool = 'ask_user_question' } = {}) {
  const callId = source.callId ?? 'call-a'
  const entry = {
    kind: 'user-message',
    role,
    source: { kind: 'user-question-reply', callId, outcome: 'answered', ...source },
    content: [{
      type: 'text',
      text: JSON.stringify({
        kind: 'answer_to_pending_question',
        tool,
        callId,
        questions: [{ id: 'q', question: 'Proceed?' }],
        answers: [{ id: 'q', selected: ['Yes'] }],
        ...payload,
      }),
    }],
  }
  return item(entry)
}

check('promotes a timed late reply from fact to user-instruction', () => {
  const messages = [
    environment(),
    lateReplyMessage(),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  const out = liftLateReplies(messages, DEFAULT_TOOL_NAMES)
  assert.ok(out)
  assert.equal(out.length, messages.length)
  assert.notEqual(out[1], messages[1])
  const entry = JSON.parse(out[1].content[0].text)
  assert.equal(entry.kind, 'user-message')
  assert.equal(entry.role, 'user-instruction')
  assert.equal(entry.source.kind, 'user-question-reply')
  assert.match(entry.content[0].text, /answer_to_pending_question/)
  assert.equal(out[0], messages[0])
  assert.equal(out[2], messages[2])
})

check('leaves non-matching replies and malformed payloads unmodified', () => {
  const messages = [
    lateReplyMessage({ role: 'user-instruction' }),
    lateReplyMessage({ tool: 'other_tool' }),
    lateReplyMessage({ payload: { callId: 'call-other' } }),
    lateReplyMessage({ source: { kind: 'user' } }),
  ]
  assert.equal(liftLateReplies(messages, DEFAULT_TOOL_NAMES), undefined)
  assert.equal(isPendingOutcome('{"pending":true}'), true)
  assert.equal(isPendingOutcome('{"pending":false}'), false)
  assert.equal(isPendingOutcome('not json'), false)
})

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall checks passed')
}
