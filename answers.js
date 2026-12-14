/**
 * Pure helpers that turn the user's answers to `ask_user_question` calls into
 * Auto review history items.
 *
 * The reviewer that guards the experimental Auto permission preset rebuilds its
 * request from the Session log and keeps only user prompts and assistant
 * tool calls: every tool outcome is dropped. A blocking `ask_user_question`
 * answer is delivered to the agent as an ordinary tool outcome, so the
 * reviewer never learns that the user already authorized the work and denies
 * the following medium-risk call as unauthorized.
 *
 * These helpers rebuild the missing items from the same Session log and splice
 * them into one review request in the reviewer's own item vocabulary, so the
 * main conversation, the Session log, and the reviewer's token/caching shape
 * stay as they are apart from the returned message array.
 *
 * DSH 0.3 keeps those item shapes but adds two outcome forms this module must
 * not mistake for an answer: a timed `ask_user_question` that expires returns a
 * successful `{ pending: true, callId, message }` result, and a PTC sub-call
 * still settles as `tool/ptc-dispatch` with the JSON-normalized arguments the
 * reviewer pretty-prints for its `ptc-inner` history item.
 *
 * @module dsh-auto-review-ask-user-context/answers
 */

/** Tool names whose recorded outcome is a user's answer. */
export const DEFAULT_TOOL_NAMES = ['ask_user_question']

/** Separator of a pairing key; a JSON string never contains a raw NUL. */
const SEPARATOR = '\u0000'

/** Call modes Auto review distinguishes in its history. */
const NATIVE = 'native'
const PTC_INNER = 'ptc-inner'

/** Render one durable JSON value exactly as Auto review renders history. */
function json(value) {
  return JSON.stringify(value, null, 2)
}

/** Pairing key of one reviewed call and the answer its outcome recorded. */
export function callKey(mode, argumentsText) {
  return `${mode}${SEPARATOR}${String(argumentsText)}`
}

/** Whether one recorded outcome is a timed question's "not answered yet" marker. */
export function isPendingOutcome(text) {
  try {
    const value = JSON.parse(text)
    return value !== null && typeof value === 'object' && !Array.isArray(value) && value.pending === true
  } catch {
    return false
  }
}

/** Join the text blocks of one recorded outcome, or `undefined` when it has none. */
function outcomeText(blocks) {
  if (!Array.isArray(blocks)) return undefined
  const texts = []
  for (const block of blocks) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      texts.push(block.text)
    }
  }
  return texts.length === 0 ? undefined : texts.join('\n')
}

/**
 * Collect one user answer per answered call, keyed by the exact identity Auto
 * review shows for that call.
 *
 * A native call is keyed by its raw logged argument string, and a PTC inner
 * call by the pretty-printed JSON of its logged arguments, because those are
 * the strings the reviewer sees in a history item. Failed and cancelled calls
 * contribute nothing.
 *
 * @param events - every Session event, in log order.
 * @param toolNames - tool names whose outcome is a user answer.
 * @returns answer text per `callKey`, oldest first.
 */
export function collectAnswers(events, toolNames = DEFAULT_TOOL_NAMES) {
  const names = new Set(toolNames)
  /** Native calls awaiting their outcome, by call id. */
  const waiting = new Map()
  const answers = new Map()
  const record = (key, text) => {
    const bucket = answers.get(key)
    if (bucket === undefined) answers.set(key, [text])
    else bucket.push(text)
  }
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    const data = event.data
    if (data === null || typeof data !== 'object') continue
    switch (event.type) {
      case 'tool/call': {
        if (!names.has(data.name)) break
        waiting.set('call' + SEPARATOR + String(data.callId), callKey(NATIVE, data.arguments ?? ''))
        break
      }
      case 'tool/result': {
        const message = data.message
        if (message === null || typeof message !== 'object') break
        if (message.isError === true || data.error !== undefined) break
        const callId = message.toolCallId ?? message.source?.callId
        const key = waiting.get('call' + SEPARATOR + String(callId))
        if (key === undefined) break
        waiting.delete('call' + SEPARATOR + String(callId))
        const text = outcomeText(message.content)
        if (text !== undefined && !isPendingOutcome(text)) record(key, text)
        break
      }
      case 'tool/ptc-dispatch': {
        // The PTC bridge records the sibling JSON parse of the dispatched value,
        // so its pretty-printed form is byte-identical to the reviewed call's.
        if (!names.has(data.name) || data.isError === true) break
        const text = outcomeText(data.content)
        if (text !== undefined && !isPendingOutcome(text)) record(callKey(PTC_INNER, json(data.arguments)), text)
        break
      }
      default:
        break
    }
  }
  return answers
}

/** Read one review message as one history item, when it is shaped like one. */
function historyEntry(message) {
  if (message === null || typeof message !== 'object') return undefined
  if (message.role !== 'user') return undefined
  const content = message.content
  if (!Array.isArray(content) || content.length !== 1) return undefined
  const [block] = content
  if (block === null || typeof block !== 'object' || block.type !== 'text' || typeof block.text !== 'string') return undefined
  let value
  try {
    value = JSON.parse(block.text)
  } catch {
    return undefined
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value
}

/**
 * Report whether one review request mentions a call to a question tool at all.
 *
 * This is a cheap pre-filter for the common case: a review whose history holds
 * no question call cannot be repaired by this plugin, so the caller can skip
 * reading the Session log entirely. The raw JSON text is searched first, and
 * only candidates are parsed.
 *
 * @param messages - the review request's messages.
 * @param toolNames - tool names whose outcome is a user answer.
 */
export function carriesQuestionCall(messages, toolNames = DEFAULT_TOOL_NAMES) {
  if (!Array.isArray(messages) || messages.length < 2) return false
  const names = new Set(toolNames)
  const needles = [...names].map(name => JSON.stringify(name))
  const limit = messages.length - 1
  for (let index = 0; index < limit; index += 1) {
    const message = messages[index]
    if (message === null || typeof message !== 'object' || message.role !== 'user') continue
    const content = message.content
    if (!Array.isArray(content) || content.length !== 1) continue
    const [block] = content
    if (block === null || typeof block !== 'object' || typeof block.text !== 'string') continue
    if (!needles.some(needle => block.text.includes(needle))) continue
    const entry = historyEntry(message)
    if (entry === undefined) continue
    if (entry.kind === 'tool-call' && typeof entry.name === 'string' && names.has(entry.name)) return true
  }
  return false
}

/** Build the reviewer-facing text of one answer item. */
function answerText(toolName, answer) {
  return [
    `The user answered the ${toolName} call immediately above.`,
    'Answer recorded by the answer UI and authored by the user:',
    answer,
    'A selected option label or custom text in that answer is the user\'s own instruction for the action, target, and scope it names.',
    'An empty "selected" array with no "custom" means the user skipped the question and authorized nothing.',
  ].join('\n')
}

/**
 * Splice one user-answer history item after every reviewed call that the user
 * answered, in the reviewer's own item vocabulary.
 *
 * The final message is left alone: Auto review defines it as the pending call,
 * and a user item after it would break that contract. Answers for calls the
 * review no longer mentions are ignored, which keeps a compacted surface and a
 * resumed Session safe.
 *
 * @param messages - the review request's messages.
 * @param answers - `collectAnswers` output.
 * @param toolNames - tool names whose outcome is a user answer.
 * @returns a new message array, or `undefined` when nothing was added.
 */
export function injectAnswers(messages, answers, toolNames = DEFAULT_TOOL_NAMES) {
  if (!Array.isArray(messages) || messages.length < 2 || answers.size === 0) return undefined
  const names = new Set(toolNames)
  const queues = new Map()
  for (const [key, list] of answers) queues.set(key, [...list])
  const injected = []
  let added = 0
  const limit = messages.length - 1
  for (let index = 0; index < limit; index += 1) {
    const message = messages[index]
    injected.push(message)
    const entry = historyEntry(message)
    if (entry === undefined) continue
    if (entry.kind !== 'tool-call' || typeof entry.name !== 'string' || !names.has(entry.name)) continue
    const mode = entry.mode === NATIVE ? NATIVE : entry.mode === PTC_INNER ? PTC_INNER : undefined
    if (mode === undefined) continue
    const queue = queues.get(callKey(mode, entry.arguments ?? ''))
    if (queue === undefined || queue.length === 0) continue
    const text = answerText(entry.name, queue.shift())
    injected.push({
      role: 'user',
      content: [{
        type: 'text',
        text: json({
          kind: 'user-message',
          role: 'user-instruction',
          source: { kind: 'user' },
          content: [{ type: 'text', text }],
        }),
      }],
    })
    added += 1
  }
  if (added === 0) return undefined
  injected.push(messages[limit])
  return injected
}
