/**
 * Focused checks for the pure answer-extraction and splice logic.
 *
 * Run with: <node> test/answers.test.mjs
 */

import assert from 'node:assert/strict'
import { collectAnswers, injectAnswers, carriesQuestionCall, callKey, DEFAULT_TOOL_NAMES } from '../answers.js'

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
  assert.deepEqual(answers.get(callKey('native', QUESTIONS)), [ANSWER])
})

check('ignores outcomes of tools that are not question tools', () => {
  const answers = collectAnswers([
    { type: 'tool/call', data: { callId: 'c1', name: 'pwsh', arguments: '{}' } },
    { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'c1' }, toolCallId: 'c1', content: [{ type: 'text', text: 'out' }] } } },
  ])
  assert.equal(answers.size, 0)
})

check('ignores failed question calls', () => {
  const base = [
    { type: 'tool/call', data: { callId: 'c1', name: 'ask_user_question', arguments: QUESTIONS } },
  ]
  const isError = collectAnswers([...base, {
    type: 'tool/result',
    data: { message: { source: { kind: 'tool', callId: 'c1' }, toolCallId: 'c1', isError: true, content: [{ type: 'text', text: 'Error: no answerer' }] } },
  }])
  assert.equal(isError.size, 0)
  const structured = collectAnswers([...base, {
    type: 'tool/result',
    data: {
      message: { source: { kind: 'tool', callId: 'c1' }, toolCallId: 'c1', content: [{ type: 'text', text: 'x' }] },
      error: { name: 'E', code: 'CANCELLED' },
    },
  }])
  assert.equal(structured.size, 0)
})

check('ignores a timed question that timed out before the user answered', () => {
  const answers = collectAnswers([
    { type: 'tool/call', data: { callId: 'call-a', name: 'ask_user_question', arguments: QUESTIONS } },
    { type: 'tool/result', data: { message: {
      source: { kind: 'tool', callId: 'call-a' },
      toolCallId: 'call-a',
      content: [{ type: 'text', text: PENDING }],
    } } },
  ])
  assert.equal(answers.size, 0, 'a pending timeout is not a user answer')
})

check('ignores a PTC timed question that timed out before the user answered', () => {
  const args = { questions: [{ id: 'q', question: 'go?' }] }
  const answers = collectAnswers([{
    type: 'tool/ptc-dispatch',
    data: {
      rootCallId: 'root',
      parentCallId: 'parent',
      subCallId: 'sub',
      name: 'ask_user_question',
      arguments: args,
      isError: false,
      content: [{ type: 'text', text: PENDING }],
    },
  }])
  assert.equal(answers.size, 0, 'a pending timeout is not a user answer')
})

check('collects a PTC inner answer keyed by the pretty-printed arguments', () => {
  const args = { questions: [{ id: 'q', question: 'go?' }] }
  const answers = collectAnswers([{
    type: 'tool/ptc-dispatch',
    data: {
      rootCallId: 'root',
      parentCallId: 'parent',
      subCallId: 'sub',
      name: 'ask_user_question',
      arguments: args,
      isError: false,
      content: [{ type: 'text', text: ANSWER }],
    },
  }])
  assert.equal(answers.size, 1)
  assert.deepEqual(answers.get(callKey('ptc-inner', JSON.stringify(args, null, 2))), [ANSWER])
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
  // Everything before and after the insertion is byte-identical.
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
    { type: 'tool/call', data: { callId: 'q1', name: 'ask_user_question', arguments: QUESTIONS } },
    { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'q1' }, toolCallId: 'q1', content: [{ type: 'text', text: 'first' }] } } },
    { type: 'tool/call', data: { callId: 'q2', name: 'ask_user_question', arguments: QUESTIONS } },
    { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'q2' }, toolCallId: 'q2', content: [{ type: 'text', text: 'second' }] } } },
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

check('detects a reviewed question call, and ignores a schema without one', () => {
  const withCall = [
    environment(),
    item({ kind: 'tool-schema', role: 'fact', mode: 'native', name: 'ask_user_question', description: 'Ask the user.', parameters: {} }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'ask_user_question', arguments: QUESTIONS }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  assert.equal(carriesQuestionCall(withCall, DEFAULT_TOOL_NAMES), true)
  const schemaOnly = [
    environment(),
    item({ kind: 'tool-schema', role: 'fact', mode: 'native', name: 'ask_user_question', description: 'Ask the user.', parameters: {} }),
    item({ kind: 'tool-call', role: 'fact', mode: 'native', name: 'pwsh', arguments: '{}' }),
  ]
  assert.equal(carriesQuestionCall(schemaOnly, DEFAULT_TOOL_NAMES), false)
  assert.equal(carriesQuestionCall([environment()], DEFAULT_TOOL_NAMES), false)
  assert.equal(carriesQuestionCall(withCall, ['other_tool']), false)
})

check('tolerates malformed events and messages', () => {
  assert.equal(collectAnswers([null, undefined, 42, { type: 'tool/call' }, { type: 'tool/result' }]).size, 0)
  const entries = [
    { role: 'assistant', content: [] },
    { role: 'user', content: 'text' },
    { role: 'user', content: [{ type: 'text', text: 'not json' }] },
    { role: 'user', content: [{ type: 'text', text: '[]' }] },
    undefined,
  ]
  assert.equal(injectAnswers(entries, collectAnswers(nativeSession()), DEFAULT_TOOL_NAMES), undefined)
})

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall checks passed')
}
