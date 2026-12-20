/**
 * Pure helpers that turn the user's answers and one-time approvals into Auto
 * review history items.
 *
 * The reviewer that guards the experimental Auto permission preset rebuilds its
 * request from the Session log and keeps only user prompts and assistant tool
 * calls: every tool outcome is dropped. A blocking `ask_user_question` answer
 * arrives as an ordinary tool outcome, a timed question's late reply arrives as
 * a `user/message` with source `user-question-reply` that the reviewer treats
 * as a fact, and a one-time approval is only recorded in the audit pair
 * `approval/asked` / `approval/decided`. These helpers rebuild the missing
 * authority from those records and splice it into one review request in the
 * reviewer's own item vocabulary.
 *
 * A call key includes the mode, tool name and logged arguments. Answers and
 * approvals keep one slot per logged call, including unanswered calls, so a
 * later answer cannot be paired with an earlier call that happens to have the
 * same arguments. Splicing only happens when the review surface exposes the
 * same number of calls for that key as the Session log, so compaction cannot
 * move a stale grant to a newer call.
 *
 * DSH 0.3 keeps those item shapes but adds outcome forms this module must not
 * mistake for an answer: a timed `ask_user_question` that expires returns a
 * successful `{ pending: true, callId, message }` result, and a PTC sub-call
 * still settles as `tool/ptc-dispatch` with the JSON-normalized arguments the
 * reviewer pretty-prints for its `ptc-inner` history item.
 *
 * @module dsh-auto-review-ask-user-context/answers
 */

/** Tool names whose recorded outcome is a user's answer. */
export const DEFAULT_TOOL_NAMES = ['ask_user_question']

/** Separator of a pairing key; JSON text never contains a raw NUL. */
const SEPARATOR = '\u0000'

/** Call modes Auto review distinguishes in its history. */
const NATIVE = 'native'
const PTC_INNER = 'ptc-inner'

/** Render one durable JSON value exactly as Auto review renders history. */
function json(value) {
  return JSON.stringify(value, null, 2)
}

/** Pairing key of one reviewed call and the grant its record belongs to. */
export function callKey(mode, name, argumentsText) {
  return `${mode}${SEPARATOR}${name}${SEPARATOR}${String(argumentsText)}`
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

/** Append one call slot (defined only once its grant is recorded) under `key`. */
function addSlot(slots, key) {
  let list = slots.get(key)
  if (list === undefined) {
    list = []
    slots.set(key, list)
  }
  list.push(undefined)
  return { list, index: list.length - 1 }
}

/** Drop keys for which no call ever recorded a grant. */
function dropEmptySlots(slots) {
  for (const [key, list] of slots) {
    if (!list.some(value => value !== undefined)) slots.delete(key)
  }
  return slots
}

/**
 * Collect one answer slot per logged call of an answer tool, in log order.
 *
 * A slot is the recorded answer text, or `undefined` when that call has no
 * usable answer (failed, cancelled, timed out, or still waiting). The map only
 * contains keys with at least one answer, but every list keeps all holes so
 * `injectAnswers` can tell which occurrence was answered.
 *
 * Native calls are keyed by their raw logged argument string and PTC inner
 * calls by the pretty-printed JSON of their logged arguments, because those
 * are the strings the reviewer sees in a history item.
 *
 * @param events - every Session event, in log order.
 * @param toolNames - tool names whose outcome is a user answer.
 * @returns answer slots per `callKey`, oldest first.
 */
export function collectAnswers(events, toolNames = DEFAULT_TOOL_NAMES) {
  const names = new Set(toolNames)
  const slots = new Map()
  /** Native calls awaiting their outcome, by call id. */
  const waiting = new Map()
  /** PTC calls awaiting their `tool/ptc-dispatch` outcome, by sub-call id. */
  const waitingPtc = new Map()
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    const data = event.data
    if (data === null || typeof data !== 'object') continue
    switch (event.type) {
      case 'tool/call': {
        if (!names.has(data.name)) break
        waiting.set(String(data.callId), addSlot(slots, callKey(NATIVE, data.name, data.arguments ?? '')))
        break
      }
      case 'tool/result': {
        const message = data.message
        if (message === null || typeof message !== 'object') break
        const callId = message.toolCallId ?? message.source?.callId
        const wait = waiting.get(String(callId))
        if (wait === undefined) break
        waiting.delete(String(callId))
        if (message.isError === true || data.error !== undefined) break
        const text = outcomeText(message.content)
        if (text !== undefined && !isPendingOutcome(text)) wait.list[wait.index] = text
        break
      }
      case 'tool/ptc-dispatch-start': {
        if (!names.has(data.name)) break
        waitingPtc.set(String(data.subCallId), addSlot(slots, callKey(PTC_INNER, data.name, json(data.arguments))))
        break
      }
      case 'tool/ptc-dispatch': {
        const wait = waitingPtc.get(String(data.subCallId))
        if (wait === undefined) break
        waitingPtc.delete(String(data.subCallId))
        if (data.isError === true) break
        const text = outcomeText(data.content)
        if (text !== undefined && !isPendingOutcome(text)) wait.list[wait.index] = text
        break
      }
      default:
        break
    }
  }
  return dropEmptySlots(slots)
}

/**
 * Collect the one-time approvals a user granted from the approval prompt.
 *
 * Only the closed `allowed-once` outcome is a grant; rejected, cancelled and
 * unavailable outcomes authorize nothing. The audit events carry the approved
 * tool's call id, which is resolved back to the call slot the reviewer sees.
 * A missing `callId`, a mismatched tool name, or an approval for an unknown
 * call is ignored.
 *
 * @param events - every Session event, in log order.
 * @returns approval slots per `callKey`, oldest first.
 */
export function collectApprovals(events) {
  const slots = new Map()
  /** Logged calls by their id, so an approval can be attached to the right occurrence. */
  const nativeCalls = new Map()
  const ptcCalls = new Map()
  /** `approval/asked` payloads by request id until their decision is logged. */
  const asked = new Map()
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    const data = event.data
    if (data === null || typeof data !== 'object') continue
    switch (event.type) {
      case 'tool/call': {
        if (typeof data.name !== 'string' || typeof data.callId !== 'string') break
        const slot = addSlot(slots, callKey(NATIVE, data.name, data.arguments ?? ''))
        nativeCalls.set(data.callId, { ...slot, name: data.name })
        break
      }
      case 'tool/ptc-dispatch-start': {
        if (typeof data.name !== 'string' || typeof data.subCallId !== 'string') break
        const slot = addSlot(slots, callKey(PTC_INNER, data.name, json(data.arguments)))
        ptcCalls.set(data.subCallId, { ...slot, name: data.name })
        break
      }
      case 'approval/asked': {
        if (typeof data.id !== 'string' || typeof data.toolName !== 'string') break
        asked.set(data.id, {
          toolName: data.toolName,
          callId: typeof data.callId === 'string' ? data.callId : undefined,
          reason: typeof data.reason === 'string' ? data.reason : undefined,
        })
        break
      }
      case 'approval/decided': {
        if (typeof data.id !== 'string') break
        const request = asked.get(data.id)
        asked.delete(data.id)
        if (request === undefined || request.callId === undefined || data.outcome !== 'allowed-once') break
        const native = nativeCalls.get(request.callId)
        const ptc = ptcCalls.get(request.callId)
        const call = native !== undefined && native.name === request.toolName
          ? native
          : ptc !== undefined && ptc.name === request.toolName
            ? ptc
            : undefined
        if (call === undefined) break
        call.list[call.index] = { reason: request.reason }
        break
      }
      default:
        break
    }
  }
  return dropEmptySlots(slots)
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

/** Whether one review history item is a tool call with a known call mode. */
function toolCallEntry(entry) {
  if (entry === undefined || entry.kind !== 'tool-call' || typeof entry.name !== 'string') return undefined
  const mode = entry.mode === NATIVE ? NATIVE : entry.mode === PTC_INNER ? PTC_INNER : undefined
  if (mode === undefined) return undefined
  return { mode, name: entry.name, argumentsText: entry.arguments ?? '' }
}

/** Count how many calls each key has in the review surface's visible history. */
function visibleCallCounts(messages, limit, names) {
  const counts = new Map()
  for (let index = 0; index < limit; index += 1) {
    const call = toolCallEntry(historyEntry(messages[index]))
    if (call === undefined || (names !== undefined && !names.has(call.name))) continue
    const key = callKey(call.mode, call.name, call.argumentsText)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/** Keys whose visible occurrence count matches the Session log's slot count. */
function alignedKeys(counts, slots) {
  const keys = new Set()
  for (const [key, count] of counts) {
    if (slots.get(key)?.length === count) keys.add(key)
  }
  return keys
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

/** Build the reviewer-facing text of one one-time approval item. */
function approvalText(toolName, approval) {
  const text = [
    `The user approved the ${toolName} call immediately above through the approval prompt (allowed once).`,
    'This one-time approval covers only that exact call; it is not authorization for any other call or a wider scope.',
  ]
  if (approval.reason !== undefined) text.push(`The approval prompt's reason was: ${approval.reason}`)
  return text.join('\n')
}

/** Build one synthetic reviewer history message carrying a user instruction. */
function instructionMessage(text) {
  return {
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
  }
}

/**
 * Splice one user-answer history item after every reviewed call that the user
 * answered, in the reviewer's own item vocabulary.
 *
 * The final message is left alone: Auto review defines it as the pending call,
 * and a user item after it would break that contract. A key is rewritten only
 * when the review surface shows exactly as many calls for it as the Session
 * log slot list holds; a compacted surface is left untouched instead of
 * pairing an older answer with a newer same-arguments call.
 *
 * @param messages - the review request's messages.
 * @param answers - `collectAnswers` output.
 * @param toolNames - tool names whose outcome is a user answer.
 * @returns a new message array, or `undefined` when nothing was added.
 */
export function injectAnswers(messages, answers, toolNames = DEFAULT_TOOL_NAMES) {
  if (!Array.isArray(messages) || messages.length < 2 || answers.size === 0) return undefined
  const names = new Set(toolNames)
  const limit = messages.length - 1
  const usable = alignedKeys(visibleCallCounts(messages, limit, names), answers)
  if (usable.size === 0) return undefined
  const injected = []
  const cursor = new Map()
  let added = 0
  for (let index = 0; index < limit; index += 1) {
    const message = messages[index]
    injected.push(message)
    const call = toolCallEntry(historyEntry(message))
    if (call === undefined || !usable.has(callKey(call.mode, call.name, call.argumentsText))) continue
    const key = callKey(call.mode, call.name, call.argumentsText)
    const position = cursor.get(key) ?? 0
    cursor.set(key, position + 1)
    const answer = answers.get(key)[position]
    if (typeof answer !== 'string') continue
    injected.push(instructionMessage(answerText(call.name, answer)))
    added += 1
  }
  if (added === 0) return undefined
  injected.push(messages[limit])
  return injected
}

/**
 * Splice one one-time-approval history item after every call the user approved
 * through the approval prompt (outcome `allowed-once`).
 *
 * It uses the same occurrence alignment as `injectAnswers`: an approval is only
 * attached when the visible calls for that key match the logged occurrences.
 *
 * @param messages - the review request's messages.
 * @param approvals - `collectApprovals` output.
 * @returns a new message array, or `undefined` when nothing was added.
 */
export function injectApprovals(messages, approvals) {
  if (!Array.isArray(messages) || messages.length < 2 || approvals.size === 0) return undefined
  const limit = messages.length - 1
  const usable = alignedKeys(visibleCallCounts(messages, limit), approvals)
  if (usable.size === 0) return undefined
  const injected = []
  const cursor = new Map()
  let added = 0
  for (let index = 0; index < limit; index += 1) {
    const message = messages[index]
    injected.push(message)
    const call = toolCallEntry(historyEntry(message))
    if (call === undefined) continue
    const key = callKey(call.mode, call.name, call.argumentsText)
    if (!usable.has(key)) continue
    const position = cursor.get(key) ?? 0
    cursor.set(key, position + 1)
    const approval = approvals.get(key)[position]
    if (approval === undefined) continue
    injected.push(instructionMessage(approvalText(call.name, approval)))
    added += 1
  }
  if (added === 0) return undefined
  injected.push(messages[limit])
  return injected
}

/** The `answer_to_pending_question` payload inside a timed question's late reply. */
function lateReplyPayload(entry, names) {
  if (entry.kind !== 'user-message' || entry.role !== 'fact') return undefined
  const source = entry.source
  if (source === null || typeof source !== 'object' || source.kind !== 'user-question-reply') return undefined
  if (typeof source.callId !== 'string' || !Array.isArray(entry.content)) return undefined
  for (const block of entry.content) {
    if (block === null || typeof block !== 'object' || block.type !== 'text' || typeof block.text !== 'string') continue
    let payload
    try {
      payload = JSON.parse(block.text)
    } catch {
      continue
    }
    if (payload === null || typeof payload !== 'object' || payload.kind !== 'answer_to_pending_question') continue
    if (typeof payload.tool !== 'string' || !names.has(payload.tool)) continue
    if (payload.callId !== source.callId || !Array.isArray(payload.answers)) continue
    return payload
  }
  return undefined
}

/**
 * Promote timed questions' late replies from `fact` to `user-instruction`.
 *
 * After a timed `ask_user_question` window closes, DSH records the user's
 * later answer as a `user/message` whose source is `user-question-reply`. Auto
 * review labels every non-`user` prompt a fact, so that answer cannot authorize
 * the medium-risk action the user just chose. Rewriting the retained item's
 * role lets the reviewer treat the same user reply with the authority it has.
 * The payload is validated against the source's call id and configured tool
 * name before the role is lifted.
 *
 * @param messages - the review request's messages.
 * @param toolNames - tool names whose outcome is a user answer.
 * @returns a new message array, or `undefined` when nothing changed.
 */
export function liftLateReplies(messages, toolNames = DEFAULT_TOOL_NAMES) {
  if (!Array.isArray(messages) || messages.length === 0) return undefined
  const names = new Set(toolNames)
  let changed = false
  const next = messages.map((message) => {
    const entry = historyEntry(message)
    if (entry === undefined || lateReplyPayload(entry, names) === undefined) return message
    changed = true
    return {
      ...message,
      content: [{ type: 'text', text: json({ ...entry, role: 'user-instruction' }) }],
    }
  })
  return changed ? next : undefined
}
