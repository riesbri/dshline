/**
 * Real Sessions for tests, without a running agent loop.
 *
 * Harness builds a Session from Session DATA that a `sessionData` provider
 * creates, so a store alone can no longer mint one. Upstream's testkit ships the
 * in-memory provider and fixtures over it, but every fixture that publishes a
 * live Session is asynchronous, because a persisted provider has to flush first.
 * The memory provider has nothing to flush, and most tests here build their
 * Session inside a synchronous factory, so these helpers take the same real
 * steps — data, `prepare`, `enter`, `announce` — in one synchronous call.
 *
 * Nothing here is a fake: the Session, the store, and the log validation are
 * all Harness's. A test that needs real persistence mounts it itself and uses
 * the testkit's `createLiveSession`.
 */

import { Context } from '@deepseek-ai/cordis'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { buildSessionHeader, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, SessionHeader, SessionHeaderMeta } from '@deepseek-ai/dsh-session'
import type { SessionData } from '@deepseek-ai/dsh-session-data'
import SessionStore, { Session as StoreSession } from '@deepseek-ai/dsh-session-store'

/** What a test may say about the Session it wants. */
export interface TestSessionOptions {
  /** Storage fields folded into the new header. */
  readonly meta?: SessionHeaderMeta
  /** Events already in the log, contiguous from seq 0. */
  readonly seed?: readonly SessionEvent[]
  /** Exact fork-inherited prefix length; only a seeded header may carry one. */
  readonly inheritedEventCount?: number
}

/** Distinguishes the Sessions of tests that do not care what theirs is called. */
let unnamed = 0

/**
 * Mount the Session store and an in-memory data provider.
 * @param ctx - test context that owns both services.
 */
export async function mountSessions(ctx: Context): Promise<void> {
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionStore)
}

/** Wrap one header and seed as writable in-memory data. */
function memoryData(
  provider: MemorySessionDataService,
  header: SessionHeader,
  seed: readonly SessionEvent[] = [],
  inheritedEventCount = 0,
): SessionData {
  return provider.replayDecodedLog({
    header,
    events: structuredClone([...seed]),
    inheritedEventCount: SessionLogOffset(inheritedEventCount),
    eventState: 'detached',
  })
}

/**
 * Publish a new Session into `ctx.sessions`, as {@link mountSessions} set it up.
 * @param ctx - context whose store receives the Session.
 * @param id - its identity, or omitted for a generated one.
 * @param options - header fields and seeded history.
 * @returns the live Session; every later append publishes `session/event`.
 */
export function liveSession(ctx: Context, id?: SessionId, options: TestSessionOptions = {}): Session {
  const provider = ctx.get('sessionData')
  if (!(provider instanceof MemorySessionDataService)) throw new Error('liveSession needs mountSessions(ctx) first')
  const header = buildSessionHeader(id ?? SessionId(`test-session-${String(++unnamed)}`), options.meta)
  const data = memoryData(provider, header, options.seed, options.inheritedEventCount)
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  return session
}

/**
 * Build a Session no store knows about.
 * @param id - its identity.
 * @param header - its complete header, or omitted for a default one.
 * @returns the independent, writable Session.
 */
export function detachedSession(id: SessionId, header: SessionHeader = buildSessionHeader(id)): Session {
  return StoreSession.fromData(memoryData(new MemorySessionDataService(new Context()), header), { mode: 'create' })
}
