/**
 * Host half of the bundle: adds the user's answers to `ask_user_question` calls
 * to the Auto review reviewer's request context.
 *
 * The experimental Auto permission preset reviews every tool call with a
 * separate model request assembled from the Session log, and that assembly
 * deliberately keeps only user prompts and assistant tool calls. A blocking
 * `ask_user_question` answer arrives as a tool outcome, so the reviewer never
 * sees the authorization the user already gave and denies the following
 * medium-risk call. This plugin intercepts the reviewer's own model call on the
 * `llm/stream` waterfall, rebuilds those answers from the Session log, and
 * re-dispatches the request with one extra user-history item after each
 * answered call. Nothing else observes the change: the main conversation, the
 * Session log, and the durable tool outcomes are untouched.
 *
 * DSH 0.3 split Session lifecycle, state, and projections and deprecated the
 * synchronous event read. The listener therefore keeps the waterfall's
 * synchronous contract (it must return a stream, never a Promise) while reading
 * the log through the asynchronous `readEvents()` inside the returned iterable;
 * a host that only offers `snapshotEvents()` still works.
 *
 * @module dsh-auto-review-ask-user-context
 */

import { DEFAULT_TOOL_NAMES, carriesQuestionCall, collectAnswers, injectAnswers } from './answers.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'auto-review-ask-user-context'

/** Services this plugin cannot work without. */
export const inject = ['llm', 'sessions']

/** The `purpose` the Auto review integration stamps on its review requests. */
const DEFAULT_PURPOSE = 'auto-review'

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

/**
 * Read every Session event, tolerating a Session that cannot be read.
 *
 * DSH 0.3 exposes the asynchronous `readEvents()` and marks the synchronous
 * `snapshotEvents()` deprecated, so prefer the former; the fallback keeps the
 * bundle usable on a host that predates it.
 */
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

/**
 * Decide synchronously whether one request needs a rewrite and resolve the
 * Session it belongs to.
 *
 * The pre-filter never reads the Session log, so a review whose visible history
 * holds no question call costs nothing.
 *
 * @returns the Session and its review messages, or `undefined` when untouched.
 */
function candidate(ctx, options, purpose, toolNames, rewritten) {
  if (options === null || typeof options !== 'object') return undefined
  if (rewritten.has(options)) return undefined
  if (options.purpose !== purpose) return undefined
  const sessionId = options.sessionId
  if (typeof sessionId !== 'string' || !Array.isArray(options.messages)) return undefined
  if (!carriesQuestionCall(options.messages, toolNames)) return undefined
  const session = ctx.sessions.get(sessionId)
  if (session === undefined) return undefined
  return { session, messages: options.messages }
}

/**
 * Splice the recorded answers into one review request.
 *
 * @returns the re-dispatchable options, or `undefined` when this request needs no rewrite.
 */
async function rewrite(options, selected, toolNames, rewritten) {
  const events = await sessionEvents(selected.session)
  if (events.length === 0) return undefined
  const answers = collectAnswers(events, toolNames)
  if (answers.size === 0) return undefined
  const messages = injectAnswers(selected.messages, answers, toolNames)
  if (messages === undefined) return undefined
  const next = { ...options, messages }
  // Mark the replacement so the re-dispatched waterfall call resolves to the
  // adapter instead of rewriting itself again.
  rewritten.add(next)
  return next
}

/**
 * Install the review-request rewrite.
 *
 * @param ctx - owning context; the listener is disposed with it.
 * @param config - optional `purpose` and `toolNames` overrides from the row's config.
 */
export function apply(ctx, config = {}) {
  const purpose = typeof config?.purpose === 'string' && config.purpose !== ''
    ? config.purpose
    : DEFAULT_PURPOSE
  const configured = Array.isArray(config?.toolNames)
    ? config.toolNames.filter(name => typeof name === 'string' && name !== '')
    : []
  const toolNames = configured.length > 0 ? configured : [...DEFAULT_TOOL_NAMES]
  const rewritten = new WeakSet()

  ctx.on('llm/stream', (options, next) => {
    let selected
    try {
      selected = candidate(ctx, options, purpose, toolNames, rewritten)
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
        replacement = await rewrite(options, selected, toolNames, rewritten)
      } catch (error) {
        report(ctx, 'could not add the user\'s answers to an Auto review request', error)
        yield* next()
        return
      }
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
