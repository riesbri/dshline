/**
 * Resumed-transcript replay, exercised through the real attachment.
 *
 * The boundary this pins is WHERE the history comes from. Once
 * `ctx.agents.resume` has returned the owned `AgentHandle`, the attached Agent's
 * live Harness `Session` is the authority for its own log:
 * `agent.session.snapshotEvents()`. The logical-corpus service
 * (`ctx.sessionQuery`) answers for sessions this window does NOT own, so a
 * resumed attachment never consults it — and a deployment that mounts no
 * `sessionQuery` at all still replays everything the Session holds.
 *
 * The smallest assembled seam that can prove that: a real cordis `Context` with
 * the real `TuiSlots` registry mounted, a fake window whose draw/paintNow
 * compose that registry (exactly what the production window's scheduler does),
 * a REAL Harness `Session` carrying representative history, and a fake agent
 * whose `followup`/`steer` record every dispatch. The optional capability
 * services (`jobs`, `subagents`, `goals`, `tokenMeter`, `fs`, projections) are
 * omitted and resolve to undefined, and the three hard services the attachment
 * touches (`tools.get`, `commands.list/execute`, and `userQuestions`) are
 * minimal doubles.
 */
import AgentRegistry from '@deepseek-ai/dsh-agent'
import { WindowModel } from '../src/window-model.ts'

import { describe, expect, it, vi } from 'vitest'
import { Context as RealContext } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import PermissionPresetService from '@deepseek-ai/dsh-permission-presets'
import type { Config } from '@deepseek-ai/dsh-permission-presets'
import { type Session, SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as SessionTurnOutline from '@deepseek-ai/dsh-session-turn-outline'
// The `workspace/changes` Session event's payload type, so a test can append a
// real one rather than a hand-built stand-in. Type-only: the recorder itself is
// not mounted here, and nothing in this test needs it to be.
import type {} from '@deepseek-ai/dsh-workspace-changes/types'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import { stripAnsi, type Key } from '@dshline/renderer'
import { attachSession } from '../src/attachment.ts'
import { TuiSlots } from '../src/slots.ts'
import { pricingFrom } from '../src/usage.ts'
import type { AttachOutcome } from '../src/sessions/reopen.ts'
import type { Window } from '../src/window.ts'
import { detachedSession, liveSession, mountSessions } from './sessions.ts'

/** One user prompt the replayed history carries, the flood's marker line. */
const PAST_PROMPT = 'first past prompt'

/** The structural slice of a Session the attachment reads. */
interface SessionSource {
  readonly id: unknown
  readonly header: { readonly cwd?: string }
  snapshotEvents(): readonly SessionEvent[]
}

/**
 * A real detached Harness Session carrying one human prompt.
 * @returns the live Session a resumed handle would own.
 */
function sessionWithHistory(): Session {
  const session = detachedSession(SessionId('resumed-session'))
  session.append(
    'user/message',
    createUserMessage({ content: [{ type: 'text', text: PAST_PROMPT }], source: { kind: 'user' } }),
    { surfaceOp: 'append' },
  )
  return session
}

/**
 * A Session stand-in over a fixed event list, for projection cases whose event
 * data is laborious to append through the real format.
 * @param events - the events the snapshot returns.
 * @returns the stand-in.
 */
function overEvents(events: readonly SessionEvent[]): SessionSource {
  return { id: 'stub-session', header: { cwd: '/ws' }, snapshotEvents: () => events }
}

/**
 * A persisted turn whose first model attempt failed before it said anything.
 *
 * The shape a retry leaves behind: one log-only `assistant/attempt` carrying the
 * compacted stream of the attempt that produced no reply, then the
 * `assistant/message` that did. Replaying it must show the reply once — the
 * attempt is not a second copy of it, and no legacy exclusion rule is needed to
 * keep it out.
 */
const REPLAYED_RETRY: SessionEvent[] = [
  { type: 'turn/start', data: { turn: 1 }, time: 1 } as unknown as SessionEvent,
  {
    type: 'assistant/attempt',
    data: {
      turn: 1,
      step: 1,
      stream: [{ type: 'text-chunks', time0: 2, index: 0, dt: [], texts: ['a false start'] }],
    },
    time: 2,
  } as unknown as SessionEvent,
  {
    type: 'assistant/message',
    data: {
      turn: 1,
      step: 1,
      message: { content: [{ type: 'text', text: 'the settled answer' }] },
      stream: [{ type: 'text-chunks', time0: 3, index: 0, dt: [], texts: ['the settled answer'] }],
    },
    time: 3,
    surfaceOp: 'append',
  } as unknown as SessionEvent,
  { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } }, time: 4 } as unknown as SessionEvent,
]

/** A persisted assistant response with reasoning and visible answer text. */
const REPLAYED_REASONING: SessionEvent[] = [{
  type: 'assistant/message',
  data: {
    message: {
      content: [
        { type: 'reasoning', text: 'historical thought' },
        { type: 'text', text: 'historical answer' },
      ],
    },
  },
  time: 2,
  surfaceOp: 'append',
} as unknown as SessionEvent]

/** A recorded command, whose two lifecycle events are the only transcript trace. */
const REPLAYED_COMMAND: SessionEvent[] = [
  {
    type: 'command/run',
    data: { commandId: 'c-1', name: 'permission', args: ' read-only', source: { kind: 'user' } },
    time: 1,
  } as unknown as SessionEvent,
  {
    type: 'command/done',
    data: { commandId: 'c-1', kind: 'success', text: 'permission: read-only' },
    time: 2,
  } as unknown as SessionEvent,
]

/** What one assembled fixture exposes to a test. */
interface Fixture {
  readonly context: RealContext
  readonly done: ReturnType<typeof attachSession>
  readonly exit: () => void
  readonly disposals: () => number
  /** The window's current input route. */
  dispatch: () => ((key: Key) => void) | undefined
  /** The fake Agent the attachment drives. */
  agent: { followup: ReturnType<typeof vi.fn>; steer: ReturnType<typeof vi.fn> }
  /** The exact Session object the attachment was handed. */
  session: SessionSource
  /**
   * The source Session whose durable log seeded {@link Fixture.session}, when
   * the fixture reconstructed one. Undefined for the ordinary session cases.
   */
  source: SessionSource | undefined
  /** Rows committed to scrollback, one entry per commit. */
  commits: string[][]
  /** Live-region frames composed by draw/paintNow. */
  frames: Array<{ lines: string[] }>
}

/**
 * Assemble the attachment over a real context, a live Session, and an optional
 * corpus service.
 * @param options - the Session to resume and the services to mount.
 * @returns the fixture's observable pieces.
 */
async function fixture(options: {
  readonly session?: SessionSource
  readonly sessionQuery?: { readonly readSession: (id: unknown) => unknown }
  /**
   * Harness's workspace-change seam, provided exactly as a composition with the
   * recorder row mounted would provide it.
   */
  readonly workspaceChanges?: {
    summary: (id: unknown, seq: number) => unknown
    diff: (id: unknown, seq: number, index: number, signal: AbortSignal) => Promise<unknown>
  }
  /** Mount the real `turnOutline` projection, so `/turns` has turns to draw. */
  readonly turnOutline?: boolean
  /**
   * Build the attached Session through the store, after the plugins are up.
   *
   * A projection registry needs a REAL Session, so a workspace-change fixture
   * cannot hand this fixture a stand-in event list: it constructs a durable
   * source, appends the announcement to it, and seeds a second Session from the
   * source's log. The seeded Session therefore holds the announcement in its
   * prefix while the attachment's live listener never saw it — which is the
   * resumed shape this test is about, produced by the store rather than faked.
   */
  readonly seedSession?: (ctx: RealContext) => Session
  readonly reasoningVisible?: boolean
  readonly busyEnter?: 'queue' | 'steer'
  /**
   * Mount the real permission stack and restore this preset onto the Session's
   * own log, so the footer's value comes from Harness's fold rather than from
   * any dshline-owned permission state.
   */
  readonly resumedPermission?: { readonly config: Config; readonly preset: string }
} = {}): Promise<Fixture> {
  const ctx = new RealContext()
  await ctx.plugin(TuiSlots)
  ctx.provide('tools', { get: () => undefined })
  const commands = { execute: vi.fn(async () => undefined), list: () => [], register: () => () => {} }
  ctx.provide('commands', commands as never)
  ctx.provide('userQuestions', {} as never)
  // Mounted only when a test asks for it: the no-query regression must prove the
  // replay works with the service absent, and the boundary test proves it is
  // never consulted when present.
  if (options.sessionQuery !== undefined) ctx.provide('sessionQuery', options.sessionQuery as never)
  if (options.workspaceChanges !== undefined) ctx.provide('workspaceChanges', options.workspaceChanges as never)
  // Mounted only for the workspace-change replay proof: `/turns` reads the
  // `turnOutline` projection, and a durable `workspace/changes` event only turns
  // into a visible mark if the outline has a turn to attach it to.
  if (options.turnOutline === true) {
    await mountSessions(ctx)
    await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
    await ctx.plugin(SessionTurnOutline)
  }

  let session = options.session
  if (options.seedSession !== undefined) session = options.seedSession(ctx)
  let source: Session | undefined
  if (options.resumedPermission !== undefined) {
    const { config, preset } = options.resumedPermission
    await mountSessions(ctx)
    await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
    ctx.provide('shell', { sandboxMode: 'workspace-write' } as never)
    await ctx.plugin(ApprovalService)
    await ctx.plugin(PermissionPresetService, config)
    // Reconstruction, not reuse. The source Session's durable log is captured
    // and a NEW Session is seeded from it through the store's own replay path,
    // so the attached Session is a distinct reconstruction and is not the
    // Session object on which the permission switch was performed.
    source = liveSession(ctx, SessionId('resumed-source'))
    source.append(
      'user/message',
      createUserMessage({ content: [{ type: 'text', text: PAST_PROMPT }], source: { kind: 'user' } }),
      { surfaceOp: 'append' },
    )
    ctx.permissionPresets.set(source, preset)
    const seed = source.snapshotEvents()
    session = liveSession(ctx, SessionId('resumed-session'), { seed })
  }
  if (session === undefined) session = sessionWithHistory()

  const commits: string[][] = []
  const frames: Array<{ lines: string[] }> = []
  let dispatch: ((key: Key) => void) | undefined
  let exitHook: (() => void) | undefined
  let disposals = 0
  const compose = (): void => { frames.push(ctx.tuiSlots.compose(80, 24)) }
  const window = {
    ctx,
    terminal: { columns: () => 80, rows: () => 24 },
    exit: undefined,
    startup: { cwd: '/ws', task: undefined, resume: undefined },
    pricing: pricingFrom(undefined),
    peakHours: [],
    version: 'test',
    selection: new WindowModel(undefined),
    modelInfo: { contextWindow: undefined, reasoning: undefined },
    modelCompletionValues: () => Promise.resolve([]),
    prefs: {
      usageMode: 'cost',
      timing: false,
      cardDetail: 'compact',
      reasoningVisible: options.reasoningVisible ?? true,
      busyEnter: options.busyEnter ?? 'queue',
    },
    colorDepth: 0,
    palette: () => ({}),
    setPalette: () => {},
    themeSettings: {},
    busyEnterSettings: { current: () => 'queue', watch: () => () => {}, save: async () => undefined },
    pendingTask: undefined,
    draw: compose,
    paintNow: compose,
    commit: lines => { commits.push([...lines]) },
    clear: () => {},
    refreshModelInfo: () => {},
    requestExit: () => { exitHook?.() },
    setDispatch: handler => { dispatch = handler },
    setExit: handler => { exitHook = handler },
  } as unknown as Window

  const agent = {
    session,
    status: 'idle',
    inbox: { nextStep: [], nextTurn: [] },
    followup: vi.fn(),
    steer: vi.fn(),
    cancel: vi.fn(),
  }
  const outcome = {
    target: { kind: 'resume', id: SessionId('resumed-session') },
    attached: { handle: { agent, dispose: async () => { disposals += 1 } }, reopened: true },
  } as unknown as AttachOutcome

  // Small histories settle before input; large histories return at the first
  // cooperative yield so a test can drive the real attachment's race boundary.
  const done = attachSession(window, outcome)

  return {
    context: ctx,
    done,
    exit: () => { exitHook?.() },
    disposals: () => disposals,
    dispatch: () => dispatch,
    agent: agent as unknown as Fixture['agent'],
    session,
    source,
    commits,
    frames,
  }
}

/** Let one set of queued promises flush, without waiting time. */
async function flush(): Promise<void> {
  await new Promise<void>(resolve => setImmediate(resolve))
}

/**
 * A real resumed Session whose durable prefix holds one completed turn, and
 * optionally the `workspace/changes` announcement a previous Host recorded for it.
 *
 * Seeded through the store rather than stubbed, because the projection registry
 * reads the log and a stand-in event list is not one.
 * @param ctx - the context whose store mints the sessions.
 * @param announce - whether to record a workspace-change announcement.
 * @returns the Session an attachment would resume.
 */
function seededWithAnnouncement(ctx: RealContext, announce: boolean): Session {
  const source = liveSession(ctx, SessionId(`ws-source-${String(announce)}`))
  source.append('turn/start', { turn: 1 })
  source.append('user/message', createUserMessage({
    content: [{ type: 'text', text: PAST_PROMPT }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  if (announce) source.append('workspace/changes', { turn: 1 })
  source.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  return liveSession(ctx, SessionId(`ws-resumed-${String(announce)}`), {
    seed: source.snapshotEvents(),
  })
}

/** The most recent composed frame, as the terminal would show it. */
function latest(frames: Array<{ lines: string[] }>): string {
  return stripAnsi((frames.at(-1)?.lines ?? []).join('\n'))
}

/** Recompose the live region, which is what a keystroke asks the window to do. */
function composeLatest(frames: Array<{ lines: string[] }>): void {
  const last = frames.at(-1)
  if (last !== undefined) last.lines = [...last.lines]
}

/** The status row of the most recent composed frame. */
function status(frames: Array<{ lines: string[] }>): string {
  const lines = frames.at(-1)?.lines ?? []
  return stripAnsi(lines[lines.length - 1] ?? '')
}

/**
 * Feed one decoded keystroke to the attached window.
 * @param dispatch - the window's current input route.
 * @param key - the keystroke.
 */
function press(dispatch: ((key: Key) => void) | undefined, key: Key): void {
  expect(dispatch, 'the window must be routing input').toBeDefined()
  dispatch?.(key)
}

/**
 * Type one text key at a time, as a terminal delivers individual chars.
 * @param dispatch - the window's current input route.
 * @param text - the characters to type.
 */
function typeText(dispatch: ((key: Key) => void) | undefined, text: string): void {
  for (const char of [...text]) press(dispatch, { kind: 'text', text: char })
}

describe('replaying a resumed transcript from its live Session', () => {
  it('preserves draft edits, refuses early submission and orders live appends after history', async () => {
    const events = Array.from({ length: 160 }, (_, seq) => ({
      type: 'user/message', seq, time: seq, surfaceOp: 'append',
      data: createUserMessage({ content: [{ type: 'text', text: `historical-${String(seq).padStart(3, '0')}` }], source: { kind: 'user' } }),
    }) as SessionEvent)
    const f = await fixture({ session: overEvents(events) })
    expect(status(f.frames)).toContain('replaying')
    typeText(f.dispatch(), 'draft-kept')
    press(f.dispatch(), { kind: 'key', name: 'enter' })
    expect(f.agent.followup).not.toHaveBeenCalled()
    expect(latest(f.frames)).toContain('draft-kept')
    const appended = {
      type: 'user/message', seq: events.length, time: 200, surfaceOp: 'append',
      data: createUserMessage({ content: [{ type: 'text', text: 'live-after-prefix' }], source: { kind: 'user' } }),
    } as SessionEvent
    events.push(appended)
    f.context.emit('session/event', f.session as Session, appended)
    await vi.waitFor(() => { expect(status(f.frames)).toContain('● ready') })
    const transcript = stripAnsi(f.commits.flat().join('\n'))
    for (let seq = 0; seq < 160; seq += 1) {
      expect(transcript.split(`historical-${String(seq).padStart(3, '0')}`)).toHaveLength(2)
    }
    expect(transcript.indexOf('historical-159')).toBeLessThan(transcript.indexOf('live-after-prefix'))
    expect(transcript.split('live-after-prefix')).toHaveLength(2)
    press(f.dispatch(), { kind: 'key', name: 'enter' })
    await flush()
    expect(f.agent.followup).toHaveBeenCalledOnce()
    typeText(f.dispatch(), '/new')
    press(f.dispatch(), { kind: 'key', name: 'enter' })
    await f.done
  })

  it('quits during a replay yield without stale commits, submissions or a second handle disposal', async () => {
    const events = Array.from({ length: 500 }, (_, seq) => ({
      type: 'turn/end', seq, time: seq, data: { reason: { kind: 'completed' } },
    }) as SessionEvent)
    const f = await fixture({ session: overEvents(events) })
    const committed = f.commits.length
    f.exit()
    expect(await f.done).toBeUndefined()
    await flush()
    expect(f.commits).toHaveLength(committed)
    expect(f.dispatch()).toBeUndefined()
    expect(f.disposals()).toBe(1)
    expect(f.agent.followup).not.toHaveBeenCalled()
  })

  it('does not show a mid-replay attempt suffix again when its assembled reply arrives', async () => {
    const events = Array.from({ length: 160 }, (_, seq) => ({
      type: 'turn/end', seq, time: seq, data: { reason: { kind: 'completed' } },
    }) as SessionEvent)
    const f = await fixture({ session: overEvents(events) })
    const frame = (value: unknown): void => { f.context.emit('agent/assistant-stream', { agent: f.agent, frame: value } as never) }
    frame({ type: 'start', attemptId: 'during-replay', revision: 1, turn: 1, step: 1 })
    frame({ type: 'chunk', attemptId: 'during-replay', revision: 2, index: 0, time: 2, chunk: { type: 'text-delta', index: 0, text: 'complete ' } })
    expect(latest(f.frames)).not.toContain('complete ')
    await vi.waitFor(() => { expect(status(f.frames)).toContain('● ready') })
    frame({ type: 'chunk', attemptId: 'during-replay', revision: 3, index: 1, time: 3, chunk: { type: 'text-delta', index: 0, text: 'answer\n' } })
    const reply = {
      type: 'assistant/message', seq: events.length, time: 4, surfaceOp: 'append',
      data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: 'complete answer' }] } },
    } as SessionEvent
    events.push(reply)
    f.context.emit('session/event', f.session as Session, reply)
    frame({ type: 'end', attemptId: 'during-replay', revision: 5, index: 2, outcome: { kind: 'completed' } })
    const shown = stripAnsi(f.commits.flat().join('\n'))
    expect(shown.split('complete answer')).toHaveLength(2)
    expect(shown.split('answer')).toHaveLength(2)
    typeText(f.dispatch(), '/new')
    press(f.dispatch(), { kind: 'key', name: 'enter' })
    await f.done
  })

  it('replays the Session log with no sessionQuery service mounted', async () => {
    const { commits, frames, dispatch } = await fixture()

    const transcript = stripAnsi(commits.flat().join('\n'))
    expect(transcript).toContain(PAST_PROMPT)
    expect(transcript).toContain('· resumed — 1 earlier events')
    expect(transcript).not.toContain('resumed an empty session')

    // History is seeded from the same durable events the transcript replayed.
    press(dispatch(), { kind: 'key', name: 'up' })
    expect(latest(frames)).toContain(PAST_PROMPT)

    // And the attachment reports ready rather than a replay that never ended.
    expect(status(frames)).toContain('● ready')
  })

  it('never consults sessionQuery for the attached resumed transcript', async () => {
    const readSession = vi.fn((): never => {
      throw new Error('sessionQuery.readSession must not be consulted for an owned Agent')
    })
    const { commits } = await fixture({ sessionQuery: { readSession } })

    // The corpus service is mounted and would throw if touched; the owned live
    // Session replays regardless.
    expect(stripAnsi(commits.flat().join('\n'))).toContain(PAST_PROMPT)
    expect(readSession).not.toHaveBeenCalled()
  })

  it('shows a replayed turn’s changed files, with no read of the log of its own', async () => {
    // The end-to-end proof of the property that replaced a second whole-log
    // read, and the one a unit test over the adapter could not give. The replay
    // already walks the durable log, `workspace/changes` is a non-surface
    // durable event so it arrives in that array, and folding it there is the
    // WHOLE historical path. A reader who resumes a session must see the mark
    // on the first frame — not after opening a turn, and not never.
    const readSession = vi.fn((): never => {
      throw new Error('sessionQuery.readSession must not be consulted for an owned Agent')
    })
    const { frames, dispatch } = await fixture({
      seedSession: ctx => seededWithAnnouncement(ctx, true),
      sessionQuery: { readSession },
      workspaceChanges: { summary: () => undefined, diff: async () => undefined },
      turnOutline: true,
    })
    // The local-command registry is wired asynchronously, so the composer only
    // answers `/turns` once the attachment's own setup has settled.
    await flush()
    typeText(dispatch(), '/turns')
    press(dispatch(), { kind: 'key', name: 'enter' })
    // Submitting a command is asynchronous, and the surface paints on the
    // invalidation it schedules rather than inside the keystroke.
    await flush()

    // The durable announcement reached the adapter through the replayed array,
    // and the durable event alone is enough to mark the turn even though this
    // Host can no longer serve its summary.
    expect(latest(frames)).toContain('Δ –')
    // Which required no corpus read at all: the service that would have been
    // consulted is mounted, and it throws if touched.
    expect(readSession).not.toHaveBeenCalled()
  })

  it('marks no turn that the replayed log says nothing about', async () => {
    // The other half of the correction: a turn with no announcement carries no
    // mark. The previous shape reported these as "still looking" and drew a
    // `Δ ?` on every unmatched row of a reopened outline, which stated a fact
    // Harness never published.
    const { frames, dispatch } = await fixture({
      seedSession: ctx => seededWithAnnouncement(ctx, false),
      workspaceChanges: { summary: () => undefined, diff: async () => undefined },
      turnOutline: true,
    })
    await flush()
    typeText(dispatch(), '/turns')
    press(dispatch(), { kind: 'key', name: 'enter' })
    // Submitting a command is asynchronous, and the surface paints on the
    // invalidation it schedules rather than inside the keystroke.
    await flush()

    const outline = latest(frames)
    expect(outline).toContain(PAST_PROMPT)
    expect(outline).not.toContain('Δ')
  })

  it('keeps the empty-session banner for a genuinely empty live Session', async () => {
    const empty = detachedSession(SessionId('empty-session'))
    const { commits, frames } = await fixture({ session: empty })

    expect(stripAnsi(commits.flat().join('\n'))).toContain('· resumed an empty session')
    expect(status(frames)).toContain('● ready')
  })

  it('paints the resuming status before the ready frame', async () => {
    const { frames } = await fixture()
    const texts = frames.map(frame => stripAnsi(frame.lines.join('\n')))

    const resuming = texts.findIndex(text => text.includes('resuming session'))
    expect(resuming).toBeGreaterThanOrEqual(0)
    expect(texts[resuming]).not.toContain('● ready')
    expect(texts.some(text => text.includes('replaying 1 events'))).toBe(true)

    // The synchronous flood ends on the ordinary ready frame.
    expect(texts.at(-1)).toContain('● ready')
    expect(texts.at(-1)).not.toContain('resuming session')
  })

  it('replays a retried turn as one reply, with the failed attempt drawn as nothing', async () => {
    const { commits } = await fixture({ session: overEvents(REPLAYED_RETRY) })
    const rows = commits.flat().map(stripAnsi)
    expect(rows.filter(row => row.includes('the settled answer'))).toHaveLength(1)
    // The failed attempt's compacted stream is history, not a transcript line.
    // Expanding it to draw one would recreate the event model v2 removed.
    expect(rows.some(row => row.includes('a false start'))).toBe(false)
  })

  it('suppresses persisted reasoning while replaying but keeps the answer', async () => {
    const { commits } = await fixture({ session: overEvents(REPLAYED_REASONING), reasoningVisible: false })
    const transcript = commits.flat().join('\n')
    expect(transcript).not.toContain('historical thought')
    expect(transcript).toContain('historical answer')
  })

  it('replays command lifecycle rows and seeds them into input history', async () => {
    const { commits, frames, dispatch } = await fixture({ session: overEvents(REPLAYED_COMMAND) })
    const transcript = stripAnsi(commits.flat().join('\n'))
    expect(transcript).toContain('/permission read-only')
    expect(transcript).toContain('permission: read-only')

    press(dispatch(), { kind: 'key', name: 'up' })
    expect(latest(frames)).toContain('/permission read-only')
  })

  it('replays old compaction and permission events without flashing them', async () => {
    // The load-bearing boundary: the shared projector is also the replay path,
    // so a resumed session's history must rebuild the transcript WITHOUT
    // claiming any of it just happened. Attention is live-only.
    const historical: SessionEvent[] = [
      {
        type: 'compaction/summary',
        seq: 3,
        time: 3,
        data: {
          compactionId: 'old',
          summary: [{ type: 'text', text: 's' }],
          shadowedRange: { start: 0, end: 1 },
          shadowedSeqs: [0, 1],
          shadowedTokenCount: 95_000,
          provider: 'p',
          model: 'm',
        },
      },
      { type: 'permission/preset', seq: 4, time: 4, data: { preset: 'review' } },
    ] as unknown as SessionEvent[]
    const { commits, frames } = await fixture({ session: overEvents(historical) })

    expect(stripAnsi(commits.flat().join('\n'))).toContain('context compacted automatically · 2 entries · ~95k replaced')
    const shown = status(frames)
    expect(shown).toContain('ready')
    expect(shown).not.toContain('context compacted')
    expect(shown).not.toContain('permission →')
  })

  it('shows a resumed Session’s restored permission without dshline-owned state', async () => {
    // Reconstruction, not reuse: the source Session's durable log is captured
    // after its permission switch, and a NEW Session is seeded from that log
    // through the store. The attached Session is a distinct reconstruction, not
    // the object the switch was performed on. The deployment default is
    // `normal`, so a session that silently adopted today's default instead of
    // its own restored state would be caught.
    const permission: Config = {
      presets: {
        review: { sandbox: 'read-only', approval: 'ask' },
        normal: { sandbox: 'workspace-write', approval: 'ask' },
      },
      defaultPreset: 'normal',
    }
    const { commits, frames, session, source } = await fixture({
      resumedPermission: { config: permission, preset: 'review' },
    })

    // The attached Session is a distinct reconstruction of the source's log.
    expect(source).toBeDefined()
    expect(session).not.toBe(source)
    expect(session.id).toBe(SessionId('resumed-session'))
    expect(source?.snapshotEvents().some(event => event.type === 'permission/preset')).toBe(true)

    // The history replays, and the restored permission is the source's switch,
    // not today's `normal` default.
    expect(stripAnsi(commits.flat().join('\n'))).toContain(PAST_PROMPT)
    expect(status(frames)).toContain('review')
    expect(status(frames)).not.toContain('normal')
  })

  it('leaves the attachment usable once the synchronous replay returns', async () => {
    const { agent, dispatch } = await fixture()
    typeText(dispatch(), 'hello')
    press(dispatch(), { kind: 'key', name: 'enter' })
    await flush()
    expect(agent.followup).toHaveBeenCalledTimes(1)
    expect(agent.steer).not.toHaveBeenCalled()
  })
})
