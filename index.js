/**
 * Host half of the bundle: adds the user's answers and one-time approvals to
 * the Auto review reviewer's request context.
 *
 * The experimental Auto permission preset reviews every tool call with a
 * separate model request assembled from the Session log, and that assembly
 * deliberately keeps only user prompts and assistant tool calls. A blocking
 * `ask_user_question` answer arrives as a tool outcome, and an approval-prompt
 * grant is only recorded in the audit pair `approval/asked` /
 * `approval/decided`. The reviewer therefore never sees the authorization the
 * user already gave and denies the following medium-risk call. This plugin
 * intercepts the reviewer's own model call on the `llm/stream` waterfall,
 * rebuilds those grants from the Session log, and re-dispatches the request
 * with extra user-history items after the matching calls. Nothing else observes
 * the change: the main conversation, the Session log, and the durable tool
 * outcomes are untouched.
 *
 * DSH 0.3 split Session lifecycle, state, and projections and deprecated the
 * synchronous event read. The listener therefore keeps the waterfall's
 * synchronous contract (it must return a stream, never a Promise) while reading
 * the log through the asynchronous `readEvents()` inside the returned iterable;
 * a host that only offers `snapshotEvents()` still works. Reads are cached per
 * Session and advance from the last seen `session.seq` with `readEvents(from,
 * to)`, so a long Session is not reread in full for every review.
 *
 * @module dsh-auto-review-ask-user-context
 */

import { pathToFileURL } from 'node:url'
import {
  DEFAULT_TOOL_NAMES,
  collectAnswers,
  collectApprovals,
  injectAnswers,
  injectApprovals,
} from './answers.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'auto-review-ask-user-context'

/** Services this plugin cannot work without. */
export const inject = ['llm', 'sessions']

/** The `purpose` the Auto review integration stamps on its review requests. */
const DEFAULT_PURPOSE = 'auto-review'

/**
 * Resolve the Host-provided schemastery package.
 *
 * A locally linked bundle sits outside the profile's node_modules (its real
 * path is the checkout), so a bare import can fail even though the DSH
 * installation ships the package. The installed-package path is the fallback;
 * if neither resolves (for example the bundler-less source test), the schema
 * is omitted and the plugin keeps its defensive defaults.
 */
async function loadSchemastery() {
  try {
    const { default: schema } = await import('@deepseek-ai/schemastery')
    if (schema !== undefined) return schema
  } catch {
    // Fall through to the installation path.
  }
  const candidates = []
  const add = (base, relative) => {
    try {
      const dir = base.endsWith('/') || base.endsWith('\\') ? base : `${base}/`
      candidates.push(new URL(relative, pathToFileURL(dir)).href)
    } catch {
      // Ignore unusable Host hints and try the next one.
    }
  }
  if (process.env.DSH_PROFILE_DIR) {
    add(process.env.DSH_PROFILE_DIR, 'node_modules/@deepseek-ai/schemastery/lib/index.mjs')
  }
  if (process.env.DSH_INSTALL_DIR) {
    add(process.env.DSH_INSTALL_DIR, '../schemastery/lib/index.mjs')
  }
  if (process.resourcesPath) {
    add(process.resourcesPath, 'app.asar/dsh/node_modules/@deepseek-ai/schemastery/lib/index.mjs')
  }
  if (process.execPath) {
    try {
      const dir = new URL('./', pathToFileURL(process.execPath))
      candidates.push(new URL('resources/app.asar/dsh/node_modules/@deepseek-ai/schemastery/lib/index.mjs', dir).href)
    } catch {
      // Ignore an execPath that cannot be expressed as a file URL.
    }
  }
  for (const entry of candidates) {
    try {
      const { default: schema } = await import(entry)
      if (schema !== undefined) return schema
    } catch {
      // A candidate layout may not exist on this installation.
    }
  }
  return undefined
}

const z = await loadSchemastery()

/**
 * Row configuration schema. The two channel switches are also the fields
 * rendered by the plugin's Settings page; both default to on. `debug` is kept
 * as a deliberate, off-by-default troubleshooting switch because its logger
 * output contains the complete review context.
 */
export const Config = z === undefined
  ? undefined
  : z.object({
      purpose: z.string().default(DEFAULT_PURPOSE).description('The purpose marker of Auto review requests.'),
      toolNames: z.array(z.string()).default([...DEFAULT_TOOL_NAMES]).description('Tools whose recorded outcome is a user answer.'),
  answers: z.boolean().default(true).description('Add ask_user_question answers to the Auto review context.').volatile(),
  approvals: z.boolean().default(true).description('Add one-time approval-prompt grants to the Auto review context.').volatile(),
      debug: z.boolean().default(false).description('Log the final reviewer context snapshot. Contains the full conversation text.'),
    })

/** Report one unexpected failure without ever breaking the review path. */
function report(ctx, message, error) {
  try {
    const logger = ctx.logger
    if (logger !== undefined && typeof logger.warn === 'function') {
      logger.warn(message, error)
      return
    }
  } catch {
    // A missing or unusual logger must not mask the original failure.
  }
  try {
    globalThis.console?.warn(`[auto-review-ask-user-context] ${message}`, error)
  } catch {
    // Nothing else to report to.
  }
}

/** Read the complete Session log, tolerating a Session that cannot be read. */
async function sessionEvents(session) {
  try {
    if (typeof session.readEvents === 'function') {
      const events = await session.readEvents()
      return Array.isArray(events) ? events : []
    }
    const events = session.snapshotEvents()
    return Array.isArray(events) ? events : []
  } catch {
    return []
  }
}

/** Read one half-open event range; `undefined` means the range read failed. */
async function sessionEventRange(session, from, to) {
  try {
    const events = typeof session.readEvents === 'function'
      ? await session.readEvents(from, to)
      : session.snapshotEvents(from, to)
    return Array.isArray(events) ? events : undefined
  } catch {
    return undefined
  }
}

/**
 * Build the per-Session reader used by one plugin instance.
 *
 * A review can be caused by any grant channel, including approval events that
 * are not in the review messages, so every Auto review request reads the log.
 * When the host exposes the contiguous `session.seq`, only the newly appended
 * range is read; the collected answer and approval slots are reused while the
 * Session has not grown. A host without `seq` (or one whose range read does
 * not start at the expected seq) falls back to a full read.
 */
function createLedgerReader(toolNames) {
  const cache = new WeakMap()

  return async function ledger(session) {
    const end = session.seq
    if (Number.isInteger(end) && end >= 0) {
      let state = cache.get(session)
      if (state === undefined || state.end > end) {
        state = { end: 0, events: [] }
        cache.set(session, state)
      }
      if (state.end < end) {
        const added = await sessionEventRange(session, state.end, end)
        if (Array.isArray(added) && (state.end === 0 || added.length === 0 || added[0]?.seq === state.end)) {
          state.events = state.end === 0 ? [...added] : state.events.concat(added)
          state.end = end
          state.answers = undefined
          state.approvals = undefined
        } else {
          cache.delete(session)
        }
      }
      const settled = cache.get(session)
      if (settled !== undefined && settled.end === end) {
        if (settled.answers === undefined) {
          settled.answers = collectAnswers(settled.events, toolNames)
          settled.approvals = collectApprovals(settled.events)
        }
        return settled
      }
    }
    const events = await sessionEvents(session)
    return { events, answers: collectAnswers(events, toolNames), approvals: collectApprovals(events) }
  }
}

/**
 * Decide synchronously whether one request can need a rewrite and resolve the
 * Session it belongs to.
 *
 * Approval grants live only in Session audit events, not in the review
 * messages, so there is no message pre-filter here: an Auto review request
 * always drains through the lazy log read and is left untouched when no grant
 * applies.
 *
 * @returns the Session, or `undefined` when this request is not ours.
 */
function candidate(ctx, options, purpose, rewritten) {
  if (options === null || typeof options !== 'object') return undefined
  if (rewritten.has(options)) return undefined
  if (options.purpose !== purpose) return undefined
  const sessionId = options.sessionId
  if (typeof sessionId !== 'string' || !Array.isArray(options.messages)) return undefined
  const session = ctx.sessions.get(sessionId)
  if (session === undefined) return undefined
  return { session }
}

/**
 * Splice all recorded grants into one review request.
 *
 * @returns the re-dispatchable options, or `undefined` when no grant applies.
 */
async function rewrite(options, selected, toolNames, channels, rewritten, ledger) {
  if (!channels.answers() && !channels.approvals()) return undefined
  const state = await ledger(selected.session)
  let messages = options.messages
  if (channels.answers()) {
    const withAnswers = injectAnswers(messages, state.answers, toolNames)
    if (withAnswers !== undefined) messages = withAnswers
  }
  if (channels.approvals()) {
    const withApprovals = injectApprovals(messages, state.approvals)
    if (withApprovals !== undefined) messages = withApprovals
  }
  if (messages === options.messages) return undefined
  const next = { ...options, messages }
  // Mark the replacement so the re-dispatched waterfall call resolves to the
  // adapter instead of rewriting itself again.
  rewritten.add(next)
  return next
}

/** Log the final reviewer context when the opt-in debug switch is on. */
function logReviewSnapshot(ctx, options, messages, changed) {
  try {
    const text = `[auto-review-ask-user-context] review snapshot: ${JSON.stringify({
      changed,
      purpose: options.purpose,
      sessionId: options.sessionId,
      messageCount: messages.length,
      messages,
    })}`
    const logger = ctx.logger
    if (logger !== undefined && typeof logger.info === 'function') {
      logger.info(text)
      return
    }
    if (logger !== undefined && typeof logger.warn === 'function') {
      logger.warn(text)
      return
    }
    if (typeof globalThis.console?.info === 'function') console.info(text)
  } catch {
    // Debug output must never affect the review path.
  }
}

/**
 * Install the review-request rewrite.
 *
 * @param ctx - owning context; the listener is disposed with it.
 * @param config - optional `purpose`, `toolNames` overrides, `answers` and
 *   `approvals` channel switches (both default on), and the `debug` switch.
 */
export function apply(ctx, config = {}) {
  const purpose = typeof config?.purpose === 'string' && config.purpose !== ''
    ? config.purpose
    : DEFAULT_PURPOSE
  const configured = Array.isArray(config?.toolNames)
    ? config.toolNames.filter(name => typeof name === 'string' && name !== '')
    : []
  const toolNames = configured.length > 0 ? configured : [...DEFAULT_TOOL_NAMES]
  const enabled = (value) => (value !== null && typeof value === 'object' && typeof value.get === 'function'
    ? value.get() !== false
    : value !== false)
  const channels = {
    answers: () => enabled(config?.answers),
    approvals: () => enabled(config?.approvals),
  }
  const debug = config?.debug === true
  const rewritten = new WeakSet()
  const ledger = createLedgerReader(toolNames)

  ctx.on('llm/stream', (options, next) => {
    let selected
    try {
      selected = candidate(ctx, options, purpose, rewritten)
    } catch (error) {
      report(ctx, 'could not add the user\'s answers to an Auto review request', error)
      return next()
    }
    if (selected === undefined) return next()
    // `llm/stream` is a synchronous waterfall: the listener must return the
    // stream itself, so the asynchronous Session read happens when the returned
    // iterable is drained, not before it is returned.
    return (async function* () {
      let replacement
      try {
        replacement = await rewrite(options, selected, toolNames, channels, rewritten, ledger)
      } catch (error) {
        report(ctx, 'could not add the user\'s answers to an Auto review request', error)
        yield* next()
        return
      }
      if (debug) logReviewSnapshot(ctx, options, replacement?.messages ?? options.messages, replacement !== undefined)
      if (replacement === undefined) {
        yield* next()
        return
      }
      let stream
      try {
        stream = ctx.llm.stream(replacement)
      } catch (error) {
        // A host that refuses the re-dispatch still gets the unpatched review.
        report(ctx, 'could not re-dispatch an Auto review request with the user\'s answers', error)
        yield* next()
        return
      }
      yield* stream
    })()
  }, { global: true, prepend: true })
}
