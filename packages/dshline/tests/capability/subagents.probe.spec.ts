/**
 * Capability probe: `ctx.subagents`.
 *
 * Exercises the exact provider-neutral lifecycle contract `HarnessWork`
 * consumes — `subagent/start`/`subagent/end` scoped to the delegating parent,
 * `registerProvider`, and `SubagentActivation` — against the real
 * `@deepseek-ai/dsh-subagent` service, through the same `createHarnessWork`
 * wiring production code uses. The registered provider is a trivial in-repo
 * stand-in, not modeled on any real backend (Codex, Claude Code, …): the point
 * is the generic seam, never a provider-specific integration.
 * @module
 */
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'

import { Context, Service } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import { createInboxStub, registerTestAgent } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import SubagentRuntime, { SubagentRunId, type SubagentProvider, type SubagentResult } from '@deepseek-ai/dsh-subagent'
import { afterEach, describe, expect, it } from 'vitest'
import { createHarnessWork } from '../../src/work/index.ts'
import { liveSession, mountSessions } from '../sessions.ts'

const PROBE_PROVIDER_NAME = 'capability-probe'

/** Directory selection only: no model context or filesystem is exercised by this probe. */
class ProbeWorkingDirectory extends Service {
  constructor(ctx: Context) { super(ctx, 'workingDirectory') }
  async ensure(agent: Agent, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted()
    return agent.session.header.cwd ?? '/tmp'
  }
}

/** A non-driving parent, published through the real host registry over a real Session. */
function probeParent(ctx: Context): Agent {
  const session = liveSession(ctx, SessionId('capability-probe-parent'), { meta: { cwd: '/tmp' } })
  const inbox = createInboxStub()
  return {
    id: session.id, session, ctx, options: {}, status: 'idle', inbox, model: { current: () => undefined, select: () => {} },
    send: (message, target) => { inbox.append(target, message) },
    followup: message => { inbox.append('next-turn', message) },
    steer: message => { inbox.append('next-step', message) },
    inject: message => { inbox.append('next-step', message) },
    cancel: (_cause, options) => { if (!options?.keepInbox) inbox.clear() },
    wake: () => {},
    whenIdle: () => Promise.resolve(),
    runMaintenance: task => task(new AbortController().signal),
  }
}

/** A provider with no real backend: no process, no model, no persistence. */
function createProbeProvider(): { readonly provider: SubagentProvider, settle: (result: SubagentResult) => void } {
  let settle: ((result: SubagentResult) => void) | undefined
  const provider: SubagentProvider = {
    name: PROBE_PROVIDER_NAME,
    capabilities: { agentPreset: false, agentOptions: false, depthLimit: false },
    inheritsParentContext: false,
    start: async request => {
      void request
      return {
        id: SessionId('capability-probe-child'),
        localAgent: undefined,
        result: new Promise<SubagentResult>(resolve => { settle = resolve }),
        dispose: async () => {},
      }
    },
  }
  return { provider, settle: result => settle?.(result) }
}

describe('capability: subagents', () => {
  let scope: Scope | undefined

  afterEach(async () => {
    await scope?.dispose()
    scope = undefined
  })

  it('observes provider-neutral lifecycle through ctx.subagents and generic Work', async () => {
    const ctx = new Context()
    try {
      await mountSessions(ctx)
      await ctx.plugin(SessionProjectionRegistry)
      await ctx.plugin(AgentRegistry)
      await ctx.plugin(ProbeWorkingDirectory)
      await ctx.plugin(SubagentRuntime)
      // The human prompt operation is a public instance method on the same
      // service object, which is what lets a same-process terminal call it
      // instead of the model-authored `sendMessage`. Asserted against the real
      // runtime, not a fake.
      expect(typeof ctx.subagents.prompt).toBe('function')
      const { provider, settle } = createProbeProvider()
      ctx.subagents.registerProvider(provider)

      const parent = probeParent(ctx)
      scope = createScope(ctx, parent)
      Object.assign(parent, { ctx: scope.ctx })
      await registerTestAgent(ctx, parent)
      expect(ctx.agents.get(parent.id)).toBe(parent)

      const controller = new AbortController()
      const work = createHarnessWork(ctx, parent, () => {})
      expect(work.snapshot()).toEqual({ available: true, subagents: [], jobs: [] })

      // rc.5 also emits nested start events on the tree root. Work must
      // neither list nor expose interrupt for somebody else's direct child.
      await parent.ctx.serial('subagent/start', {
        runId: SubagentRunId('nested'),
        parentSessionId: SessionId('nested-parent'),
        id: SessionId('nested-child'),
        provider: PROBE_PROVIDER_NAME,
        local: false,
      })
      expect(work.snapshot().subagents).toEqual([])

      // A lookalike with the same durable id is not the live host owner.
      await expect(ctx.subagents.startActivation({
        provider: PROBE_PROVIDER_NAME,
        label: 'unauthorized probe',
        parent: { ...parent },
        prompt: [{ type: 'text', text: 'probe' }],
        signal: controller.signal,
        delivery: 'caller',
      })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
      expect(work.snapshot().subagents).toEqual([])

      const run = await ctx.subagents.startActivation({
        provider: PROBE_PROVIDER_NAME,
        label: 'capability probe',
        parent,
        prompt: [{ type: 'text', text: 'probe' }],
        signal: controller.signal,
        delivery: 'caller',
      })

      expect(work.snapshot().subagents).toEqual([
        expect.objectContaining({ id: String(run.childId), source: 'subagent', provider: PROBE_PROVIDER_NAME, local: false, state: 'running' }),
      ])

      settle({ output: [], stopReason: 'completed' })
      await run.result
      await run.dispose()
      // subagent/end delivery and HarnessWork's own handler are both synchronous
      // dispatch, but let any pending microtask from cordis' emit settle first.
      await Promise.resolve()

      expect(work.snapshot().subagents).toEqual([])
      work.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
