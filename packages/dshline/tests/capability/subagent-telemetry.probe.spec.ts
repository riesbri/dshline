/**
 * Capability probe: the `subagentTiming` and `tokenUsage` session projections.
 *
 * This is the compatibility evidence for the two Harness projection units a
 * Work 3.0 subagent row reads, so it mounts the REAL
 * `@deepseek-ai/dsh-subagent` and `@deepseek-ai/dsh-token-meter` over a real
 * `SessionStore` and a real projection registry, and drives them with real
 * `Session.append` calls rather than with a dshline-shaped fake. What is
 * asserted is exactly what the row claims; it does not exercise a concrete
 * `ctx.subagents` provider lifecycle or discovery backend:
 *
 * 1. both units are registered under the keys `HarnessWork` narrows its
 *    snapshot to, and reachable for a CHILD session through the generic
 *    registry — an upstream rename fails here rather than as a blank fact row;
 * 2. active time is the projection's own accumulation of post-descriptor
 *    turns, and a descriptor replayed from a fork seed does not contribute;
 *    whether the latest closed turn COMPLETED is Harness's own flag, forwarded
 *    verbatim, because the millisecond count alone cannot tell an interrupted
 *    turn from a finished one;
 * 3. the four token buckets are disjoint, so the row's total is their sum;
 * 4. `tokenUsage` has NO such descriptor reset — it folds the complete log, so
 *    a fork-seeded child's projection carries its parent's usage too, and the
 *    row must refuse to attribute that to the child;
 * 5. a live child's route comes from its own logged request envelope.
 *
 * The child Agent itself is synthetic: publishing a real one needs the agent
 * loop, which is not a dependency here. Everything it stands in front of — the
 * Session, its log, both projection folds, and the request-header fold — is
 * real, and those are the contracts under test.
 * @module
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { AssistantStreamAccumulator } from '@deepseek-ai/dsh-llm'
import type { AssistantStreamRecord, ReasoningEffortId, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SubagentRuntime, { snapshotSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { HarnessWork } from '../../src/work/index.ts'
import { activeElapsedMs, subagentDuration } from '../../src/work/model.ts'
import type { SubagentActiveTiming, SubagentWorkItem } from '../../src/work/model.ts'
import type { SubagentRunInfo } from '@deepseek-ai/dsh-subagent'
import { liveSession, mountSessions } from '../sessions.ts'

/** A fixed origin, so every asserted duration is an exact arithmetic claim. */
const ORIGIN = 1_800_000_000_000

/** Non-driving directory collaborator; these projection tests never launch a child. */
class ProbeWorkingDirectory extends Service {
  constructor(ctx: Context) { super(ctx, 'workingDirectory') }
  async ensure(agent: Agent, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted()
    return agent.session.header.cwd ?? '/tmp'
  }
}

/** Mount the real store, registry, subagent runtime, and token meter. */
async function harness(): Promise<{ ctx: Context; child: Session }> {
  const ctx = new Context()
  await mountSessions(ctx)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(ProbeWorkingDirectory)
  await ctx.plugin(SubagentRuntime)
  await ctx.plugin(TokenMeter)
  return { ctx, child: liveSession(ctx) }
}

/**
 * A Work projection observing one synthetic local child over a real Session.
 * @param ctx - the context holding the real registry.
 * @param child - the real child session the row reads.
 * @param options - the child Agent's creation-time route.
 * @returns the projection, the child Agent, and the lifecycle start hook.
 */
function work(ctx: Context, child: Session, options: Agent['options'] = {}): {
  readonly projection: HarnessWork
  readonly agent: Agent
  readonly start: () => void
} {
  const childAgent = { status: 'running', options, session: child } as unknown as Agent
  const parent = { session: liveSession(ctx), ctx } as unknown as Agent
  let started: ((info: SubagentRunInfo) => void) | undefined
  const projection = new HarnessWork({
    agent: parent,
    // Discovery is the recursive descendant walk at this generation; a fake
    // naming the retired `listChildren` fails every refresh with "not a
    // function" before a single projection fact is asserted. The answers are
    // empty because this probe covers projection folds, not the catalog.
    subagents: { listDescendants: async () => [], interrupt: () => {} } as never,
    agents: { get: () => childAgent },
    projections: ctx.sessionProjections,
    onSubagentStart: listener => { started = listener; return () => {} },
    invalidate: () => {},
  })
  return {
    projection,
    agent: childAgent,
    start: () => { started?.(edge(parent.session, child)) },
  }
}

/**
 * One settled model attempt reporting provider usage, the v2 way.
 *
 * Under session format v2 a usage sample reaches the projection inside a
 * durable Assistant settlement's own compact stream — there is no per-chunk log
 * event — so this builds that stream with the accumulator the agent loop uses
 * and appends the log-only settlement that carries it.
 * @param session - the session to append to.
 * @param turn - the turn owning the attempt.
 * @param usage - the provider-reported usage the attempt's stream ends with.
 */
function reportUsage(session: Session, turn: number, usage: TokenUsage): void {
  const accumulator = new AssistantStreamAccumulator()
  accumulator.push({ time: Date.now(), chunk: { type: 'usage', usage } })
  const stream = [...accumulator.snapshot()] as AssistantStreamRecord[]
  session.append('assistant/attempt', { turn, step: 1, stream })
}

/** The lifecycle edge for a local child of the exact session under test. */
function edge(parent: Session, child: Session): SubagentRunInfo {
  return { runId: 'run-1' as SubagentRunInfo['runId'], provider: 'spawn', id: child.id, parentSessionId: parent.id, local: true }
}

/**
 * The one Work row this probe drives.
 *
 * A named failure rather than a non-null assertion: handing `undefined` to
 * `subagentDuration` would report a fault in the elapsed arithmetic instead of
 * in the row that never appeared.
 * @param projection - the Work projection under test.
 * @returns its single subagent row.
 */
function onlyRow(projection: HarnessWork): SubagentWorkItem {
  const row = projection.snapshot().subagents.at(0)
  if (row === undefined) throw new Error('expected exactly one Work subagent row')
  return row
}

/**
 * The row's Harness timing figure, which the probe reads but never computes.
 * @param projection - the Work projection under test.
 * @returns the projected timing as published.
 */
function rowTiming(projection: HarnessWork): SubagentActiveTiming {
  const timing = onlyRow(projection).timing
  if (timing === undefined) throw new Error('expected the row to carry the subagentTiming projection')
  return timing
}

describe('capability: subagent telemetry projections', () => {
  afterEach(() => { vi.useRealTimers() })

  it('serves both units for a child session under the keys Work narrows to', async () => {
    const { ctx, child } = await harness()
    try {
      child.append('subagent/descriptor', snapshotSubagentDescriptor({
        mode: 'continuable', provider: 'spawn', label: 'Fix OAuth flow',
      }))
      const snapshot = ctx.sessionProjections.snapshot(child, ['subagentTiming', 'tokenUsage'])
      // The keys, by name: this is what "Work may show active time and tokens"
      // means, and it is the assertion an upstream rename must break.
      expect(Object.keys(snapshot.values).sort()).toEqual(['subagentTiming', 'tokenUsage'])
      expect(snapshot.values.subagentTiming).toEqual({ settledMs: 0 })
      expect(snapshot.values.tokenUsage).toEqual({
        uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('accumulates completed post-descriptor turns and holds an open one', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(ORIGIN)
    const { ctx, child } = await harness()
    try {
      const { projection, start } = work(ctx, child)
      start()
      child.append('subagent/descriptor', snapshotSubagentDescriptor({
        mode: 'continuable', provider: 'spawn', label: 'Fix OAuth flow',
      }))
      child.append('turn/start', { turn: 1 })
      vi.setSystemTime(ORIGIN + 42_000)
      child.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      // One settled turn, no open interval: the row's clock is exactly the
      // projection's figure, with nothing added by dshline — including the
      // completion fact this generation's projection gained, which dshline
      // forwards rather than re-deriving from its own lifecycle edges.
      expect(rowTiming(projection))
        .toEqual({ settledMs: 42_000, lastTurnCompleted: true, lastTurnEndedAt: expect.any(Number) })
      expect(subagentDuration(onlyRow(projection), ORIGIN + 99_000))
        .toEqual({ ms: 42_000, kind: 'active' })

      vi.setSystemTime(ORIGIN + 50_000)
      child.append('turn/start', { turn: 2 })
      vi.setSystemTime(ORIGIN + 54_000)
      // Any event inside the open turn advances the projection's own bound;
      // this one is the child entering its first model step.
      child.append('step/start', { turn: 2, step: 1 })
      const timing = rowTiming(projection)
      expect(timing).toEqual({ settledMs: 42_000, active: { since: ORIGIN + 50_000, through: ORIGIN + 54_000 } })
      // Running: the open turn advances with the frame clock.
      expect(activeElapsedMs(timing, true, ORIGIN + 60_000)).toBe(52_000)
      // Not running: it freezes at the projection's own bound instead.
      expect(activeElapsedMs(timing, false, ORIGIN + 60_000)).toBe(46_000)
      projection.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('carries an interrupted turn as incomplete instead of inferring completion', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(ORIGIN)
    const { ctx, child } = await harness()
    try {
      const { projection, start } = work(ctx, child)
      start()
      child.append('subagent/descriptor', snapshotSubagentDescriptor({
        mode: 'continuable', provider: 'spawn', label: 'Fix OAuth flow',
      }))
      child.append('turn/start', { turn: 1 })
      vi.setSystemTime(ORIGIN + 8_000)
      child.append('turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } })
      // The accumulated milliseconds are the same however a turn closed, so only
      // Harness's own flag separates an interrupted turn from a finished one.
      // Reading it from dshline's lifecycle edges instead would be a second
      // authority disagreeing with the projection this row claims to report.
      expect(rowTiming(projection))
        .toEqual({ settledMs: 8_000, lastTurnCompleted: false, lastTurnEndedAt: expect.any(Number) })
      // Opening the next turn withdraws the flag rather than leaving a stale one.
      child.append('turn/start', { turn: 2 })
      expect(rowTiming(projection))
        .toEqual({ settledMs: 8_000, active: { since: ORIGIN + 8_000, through: ORIGIN + 8_000 } })
      projection.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('does not count a fork-replayed ancestor descriptor’s turns as the child’s', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(ORIGIN)
    const { ctx, child } = await harness()
    try {
      const { projection, start } = work(ctx, child)
      start()
      // A fork seed can carry an ancestor's descriptor AND completed turns
      // under it. Every descriptor resets the accumulation, so the child's own
      // descriptor is its authoritative timing origin.
      child.append('subagent/descriptor', snapshotSubagentDescriptor({
        mode: 'continuable', provider: 'spawn', label: 'ancestor',
      }))
      child.append('turn/start', { turn: 1 })
      vi.setSystemTime(ORIGIN + 600_000)
      child.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      expect(projection.snapshot().subagents[0]?.timing?.settledMs).toBe(600_000)

      child.append('subagent/descriptor', snapshotSubagentDescriptor({
        mode: 'continuable', provider: 'spawn', label: 'Fix OAuth flow',
      }))
      child.append('turn/start', { turn: 2 })
      vi.setSystemTime(ORIGIN + 600_000 + 5_000)
      child.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
      // Ten minutes of inherited history, five seconds of this child's work.
      expect(projection.snapshot().subagents[0]?.timing)
        .toEqual({ settledMs: 5_000, lastTurnCompleted: true, lastTurnEndedAt: expect.any(Number) })
      projection.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('totals the four disjoint token buckets across the child’s whole log', async () => {
    const { ctx, child } = await harness()
    try {
      const { projection, start } = work(ctx, child)
      start()
      child.append('subagent/descriptor', snapshotSubagentDescriptor({
        mode: 'continuable', provider: 'spawn', label: 'Fix OAuth flow',
      }))
      child.append('turn/start', { turn: 1 })
      // `reasoningTokens` is already inside `outputTokens` by upstream's
      // contract, which is why the row may sum the buckets at all.
      reportUsage(child, 1, {
        inputTokens: 4_000, outputTokens: 800, cacheReadTokens: 200,
        cacheWriteTokens: 100, reasoningTokens: 300,
      })
      expect(projection.snapshot().subagents[0]?.tokens).toBe(5_100)
      projection.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses to attribute a fork-seeded child’s inherited usage to that child', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(ORIGIN)
    const { ctx } = await harness()
    try {
      // A real parent Session log with a completed turn and replacement-shaped
      // usage event, taken as the seed rather than a hand-made
      // `inheritedEventCount`: the
      // fork backend seeds a child with exactly this — a balanced
      // completed-turn prefix of its parent — and sets the inherited cut to its
      // length (dsh-subagent's `inheritedEventCount = seed.length`).
      const parent = liveSession(ctx)
      parent.append('turn/start', { turn: 1 })
      reportUsage(parent, 1, { inputTokens: 44_000, outputTokens: 1_000 })
      parent.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      const seed = parent.snapshotEvents()
      expect(seed).toHaveLength(3)

      const child = liveSession(ctx, undefined, {
        seed,
        inheritedEventCount: seed.length,
        meta: { isSeeded: true, parentSession: parent.id, origin: 'subagent' },
      })
      // The generic lineage fact the guard reads, straight from the store.
      expect(child.inheritedEventCount).toBe(seed.length)

      const { projection, start } = work(ctx, child)
      start()
      child.append('subagent/descriptor', snapshotSubagentDescriptor({
        mode: 'continuable', provider: 'fork', label: 'Fix OAuth flow',
      }))
      child.append('turn/start', { turn: 2 })
      reportUsage(child, 2, { inputTokens: 14_000, outputTokens: 1_000 })
      vi.setSystemTime(ORIGIN + 42_000)
      child.append('turn/end', { turn: 2, reason: { kind: 'completed' } })

      // Harness's projection is cumulative over the COMPLETE log: 45k inherited
      // plus 15k of the child's own. That is the documented contract, not a bug.
      expect(ctx.sessionProjections.snapshot(child, ['tokenUsage']).values.tokenUsage).toEqual({
        uncachedInputTokens: 58_000, outputTokens: 2_000, cacheReadTokens: 0, cacheWriteTokens: 0,
      })
      const row = onlyRow(projection)
      // THE REGRESSION: Work must not present that 60k as this worker's spend.
      // Removing the inherited-history guard fails here.
      expect(row.tokens).toBeUndefined()
      // The asymmetry is deliberate: `subagentTiming` DOES reset at the child's
      // own descriptor, so its active time stays honest for the same child.
      expect(row.timing).toEqual({ settledMs: 42_000, lastTurnCompleted: true, lastTurnEndedAt: expect.any(Number) })
      expect(subagentDuration(row, ORIGIN + 99_000)).toEqual({ ms: 42_000, kind: 'active' })
      projection.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reads the effective route from the child’s own logged request envelope', async () => {
    const { ctx, child } = await harness()
    try {
      const { projection, start } = work(ctx, child, { provider: 'created-with', model: 'created-model' })
      start()
      // Before any request, creation-time options are all the child has.
      expect(projection.snapshot().subagents[0]?.route)
        .toEqual({ provider: 'created-with', model: 'created-model' })
      child.append('request/header', {
        // The effort is a branded id upstream; the brand is what keeps a typed
        // spelling from being passed as an arbitrary string, and this log event
        // is the one place the probe states one.
        header: { config: { provider: 'openai-codex', model: 'gpt-x', reasoningEffort: 'high' as ReasoningEffortId } },
        reason: 'initial',
      })
      // `Session.requestHeader()` is the canonical fold of those snapshots, and
      // the envelope a request was actually built under wins outright.
      expect(projection.snapshot().subagents[0]?.route)
        .toEqual({ provider: 'openai-codex', model: 'gpt-x', reasoningEffort: 'high' })
      projection.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
