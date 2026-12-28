/**
 * The TUI's own extension registry.
 *
 * The harness is a plugin system, and this frontend is one plugin inside it —
 * but its own parts are plugins too. The status line, the approval prompt, the
 * model picker, and the composer do not know about each other: each registers a
 * view into a named slot, and the runner composes the live region from whatever
 * is registered. Adding a footer widget or replacing the approval prompt is a
 * registration, not an edit to the runner.
 *
 * The web client does the same thing with `ctx.slots`; this is the terminal's
 * equivalent, deliberately smaller — the live region is a list of lines, so a
 * slot contributes lines rather than a component tree.
 * @module dshline/slots
 */

import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { Key, LiveCursor } from '@dshline/renderer'

declare module '@deepseek-ai/cordis' {
  interface Context {
    tuiSlots: TuiSlots
  }
}

/**
 * Slots the runner composes into the live region, in this order top to bottom.
 * The names are positional on purpose: a view chooses where it sits by naming a
 * slot, so reordering the chrome never means editing the runner. This is
 * experimental pre-1.0 extension vocabulary, not a stable plugin API.
 */
export type TuiSlotName = 'stream' | 'composer' | 'completion' | 'timing' | 'status'

/** Composition order, which is the reading order on screen. */
const SLOT_ORDER: readonly TuiSlotName[] = ['stream', 'composer', 'completion', 'timing', 'status']

/**
 * A registered contributor of live-region lines.
 *
 * Experimental pre-1.0 extension vocabulary; third-party persistent rows must
 * wait for a global live-region layout budget.
 */
export interface TuiSlotView {
  /**
   * Lines this view contributes right now.
   *
   * `rows` is what is LEFT of the terminal at this point in the composition, not
   * the terminal's own height: the views above this one have already been
   * rendered and their lines subtracted. A view that bounds itself against the
   * whole screen would be budgeting against space another view has already
   * spent — which is how a tall composer plus a suggestion list grew the live
   * region past the screen.
   * @param columns - the terminal's current width, for views that fit content.
   * @param rows - the rows still unspent below this point, when the view bounds
   *   itself. What remains below THIS view is still its own to account for.
   * @returns logical lines; the screen wraps them.
   */
  render(columns: number, rows?: number): readonly string[]
  /**
   * Where the terminal cursor belongs inside THIS view's own lines, for the one
   * view that owns text entry. Row 0 is the view's first line, so a view can be
   * moved or reordered without the runner recomputing anything.
   *
   * At most one registered view should answer; the first that does wins.
   * @param columns - the terminal's current width.
   * @param rows - the same unspent-row figure {@link TuiSlotView.render} received.
   *   A self-bounding view has to slice what it draws and place its cursor inside
   *   that ONE window; two calculations of it agree everywhere except the short
   *   terminal where they must, and there the disagreement puts the cursor on
   *   chrome below this view instead of on its text.
   * @returns the placement, or undefined when this view wants no cursor.
   */
  cursor?(columns: number, rows?: number): LiveCursor | undefined
}

/**
 * A view that takes over the whole live region and every keystroke while it is
 * mounted: an approval prompt, a question, a picker. Overlays stack, and only
 * the topmost one renders and receives keys, so a question raised while an
 * approval is pending does not interleave with it. Experimental pre-1.0:
 * overlays are the supported temporary extension seam, not a stable SDK.
 */
export interface TuiOverlay extends TuiSlotView {
  /**
   * Consume one keystroke. The overlay is responsible for dismissing itself by
   * disposing its own registration.
   * @param key - the decoded keystroke.
   */
  handleKey(key: Key): void
  /** Called after the overlay becomes mounted. */
  mounted?(): void
  /** Called once when the overlay is removed, for temporary resources. */
  dispose?(): void
}

/** One registration, kept with its priority so ordering survives re-render. */
interface Registration {
  readonly view: TuiSlotView
  readonly priority: number
}

/**
 * Live-region composition registry. Every mutation notifies the runner through
 * `tui/render`, so a view that changes its own content asks for a redraw by
 * calling {@link TuiSlots.invalidate} rather than reaching for the screen.
 * Experimental pre-1.0: registrations are not yet a public plugin SDK.
 */
export class TuiSlots extends Service {
  private readonly slots = new Map<TuiSlotName, Registration[]>()
  private readonly overlays: TuiOverlay[] = []

  constructor(ctx: Context) {
    super(ctx, 'tuiSlots')
    ctx.effect(() => () => {
      // A mounted overlay may own an unref'd timer or another temporary handle.
      // Disposing only the service without informing it would leak that resource
      // after the terminal is gone. Every overlay is disposed even when one
      // throws: `splice(0)` has already removed them from the registry, so
      // stopping at the first failure would leak the rest with nothing left to
      // dispose them later. The failures are carried rather than dropped.
      const failures: unknown[] = []
      for (const overlay of this.overlays.splice(0)) {
        try {
          overlay.dispose?.()
        } catch (error: unknown) {
          failures.push(error)
        }
      }
      if (failures.length === 1) throw failures[0]
      if (failures.length > 1) throw new AggregateError(failures, 'overlay disposal failed during teardown')
    }, 'tuiSlots: overlay disposal')
  }

  /**
   * Contribute lines to a slot.
   * @param name - the slot to fill.
   * @param view - the contributor.
   * @param priority - higher renders later (further down) within the slot.
   * @returns the disposer removing this contribution.
   */
  register(name: TuiSlotName, view: TuiSlotView, priority = 0): () => void {
    const list = this.slots.get(name) ?? []
    list.push({ view, priority })
    list.sort((left, right) => left.priority - right.priority)
    this.slots.set(name, list)
    this.invalidate()
    return () => {
      const current = this.slots.get(name)
      if (current === undefined) return
      const index = current.findIndex(entry => entry.view === view)
      if (index >= 0) current.splice(index, 1)
      this.invalidate()
    }
  }

  /**
   * Mount an overlay on top of the stack, taking over rendering and input.
   *
   * The registration this call makes is transactional: a `mounted()` hook that
   * throws, or the initial redraw it requests, removes this overlay again and
   * disposes it once, so the failed overlay's registration is rolled back
   * before the failure propagates. Side effects the hook performs on its own —
   * pushing another overlay, for instance — are their own registrations and
   * outside this contract. The overlay is removed by identity BEFORE its
   * disposal runs, so a throwing disposer cannot leave it registered for
   * teardown to dispose a second time.
   * @param overlay - the overlay to mount.
   * @returns the disposer unmounting it; safe to call more than once.
   * @throws the `mounted()` or initial-invalidation failure, or an
   *   `AggregateError` carrying it with any rollback disposal or invalidation
   *   failure.
   */
  pushOverlay(overlay: TuiOverlay): () => void {
    this.overlays.push(overlay)
    try {
      overlay.mounted?.()
      this.invalidate()
    } catch (registrationError: unknown) {
      // Found by identity rather than popped: a `mounted()` hook may have
      // pushed another overlay before throwing, so this one is not assumed to
      // be the last entry. This matches the disposer below.
      const index = this.overlays.indexOf(overlay)
      if (index >= 0) this.overlays.splice(index, 1)
      // Disposal and the rollback invalidation both run even when the other
      // fails, and neither may displace the registration failure as the one
      // reported first.
      const failures: unknown[] = [registrationError]
      try {
        overlay.dispose?.()
      } catch (error: unknown) {
        failures.push(error)
      }
      // Invalidate after rollback so the remaining overlay stack or the
      // composed slots are authoritative again.
      try {
        this.invalidate()
      } catch (error: unknown) {
        failures.push(error)
      }
      if (failures.length === 1) throw registrationError
      // `SessionScope` rethrows only the first of several teardown failures,
      // but here that would hide a cleanup or redraw failure the rollback ran,
      // so all are carried, in primary → disposal → rollback-invalidation order.
      throw new AggregateError(failures, 'overlay registration failed, and its rollback also failed')
    }
    return () => {
      const index = this.overlays.indexOf(overlay)
      if (index < 0) return
      this.overlays.splice(index, 1)
      // The registration is already gone, so the base UI must be told even when
      // the disposer throws — otherwise the screen keeps showing a frame whose
      // overlay the registry no longer knows about, and nothing schedules the
      // repaint that would replace it. Mirrors the mount rollback's ordering:
      // removal, then disposal and invalidate, with every failure carried.
      const failures: unknown[] = []
      try {
        overlay.dispose?.()
      } catch (error: unknown) {
        failures.push(error)
      }
      try {
        this.invalidate()
      } catch (error: unknown) {
        failures.push(error)
      }
      if (failures.length === 1) throw failures[0]
      if (failures.length > 1) throw new AggregateError(failures, 'overlay disposal failed, and its redraw also failed')
    }
  }

  /** The overlay owning rendering and input, or undefined when none is mounted. */
  get activeOverlay(): TuiOverlay | undefined {
    return this.overlays.at(-1)
  }

  /**
   * Compose the live region.
   *
   * An overlay replaces the whole region and takes every key, so it contributes
   * no cursor: text entry belongs to the composer, which is not on screen while
   * an overlay is up.
   *
   * Each slot view is asked for its lines with the rows the views above it have
   * NOT already spent. The live region must never exceed the screen — rows that
   * have scrolled off cannot be climbed back to and erased — and no single view
   * can enforce that alone, because none of them knows how tall the others are.
   * Subtracting as it goes is what makes a self-bounding view's budget true.
   * @param columns - the terminal's current width.
   * @param rows - the terminal's current height; defaults for older callers.
   * @returns the lines to draw top to bottom, and where the cursor belongs.
   */
  compose(columns: number, rows = 24): { lines: string[]; cursor: LiveCursor | undefined } {
    const overlay = this.activeOverlay
    if (overlay !== undefined) {
      return this.boundHeight([...overlay.render(columns, rows)], undefined, rows)
    }
    const lines: string[] = []
    let cursor: LiveCursor | undefined
    for (const name of SLOT_ORDER) {
      for (const entry of this.slots.get(name) ?? []) {
        // One figure for both halves of a view's contract: rendering against one
        // window and placing the cursor against another leaves the cursor on rows
        // the frame no longer shows — inside whatever chrome follows this view.
        const available = Math.max(0, rows - lines.length)
        const own = entry.view.render(columns, available)
        const placement = cursor === undefined ? entry.view.cursor?.(columns, available) : undefined
        // Translate the view-relative row into the composed region's row space.
        if (placement !== undefined) cursor = { row: lines.length + placement.row, column: placement.column }
        lines.push(...own)
      }
    }
    return this.boundHeight(lines, cursor, rows)
  }

  /**
   * Enforce the live region's height as a last resort.
   *
   * Every view is handed the rows the views above it have not spent, but a view
   * that ignores its budget — or one added by a future capability — would push
   * the region past the screen, where the first rows have scrolled off and can
   * never be climbed back to or erased.
   *
   * The cut yields to the cursor. When a view owns the cursor, the row it points
   * at is the interactive surface a person is typing into. Rows ABOVE the cursor
   * (earlier slots: the stream, and the composer's own upper rows) are
   * surrendered first, then any excess from the bottom ends; what survives is the
   * cursor row and the rows immediately below it, which are the later slots the
   * top-drop policy already preferred (completion, timing, status). The cursor is
   * translated by the same amounts and is never mapped onto unrelated surviving
   * content. A region with no cursor keeps the simpler policy of dropping from
   * the top.
   * @param lines - the composed lines, mutated in place.
   * @param cursor - the composed cursor, in those lines.
   * @param rows - the terminal's height.
   * @returns the same lines, bounded, and a cursor that still names a drawn row.
   */
  private boundHeight(
    lines: string[],
    cursor: LiveCursor | undefined,
    rows: number,
  ): { lines: string[]; cursor: LiveCursor | undefined } {
    if (lines.length > rows) {
      const dropped = lines.length - rows
      if (cursor === undefined) {
        lines.splice(0, dropped)
      } else {
        // Drop what is above the cursor first, then what is below it, so the
        // cursor row survives whenever the region has room for it at all.
        const above = Math.min(dropped, cursor.row)
        const below = dropped - above
        lines.splice(0, above)
        if (below > 0) lines.splice(lines.length - below, below)
        cursor = { row: cursor.row - above, column: cursor.column }
      }
    }
    return { lines, cursor: lines.length === 0 ? undefined : cursor }
  }

  /**
   * Ask the runner to redraw.
   *
   * Cordis runs every listener and then wraps whatever they threw in one
   * `AggregateError` whose message names only the event. A single failure is
   * rethrown as itself, so a crash report says what broke rather than that a
   * redraw did.
   */
  invalidate(): void {
    try {
      this.ctx.emit('tui/render')
    } catch (error: unknown) {
      throw error instanceof AggregateError && error.errors.length === 1 ? error.errors[0] : error
    }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** The live region's content changed and should be redrawn. */
    'tui/render': () => void
  }
}
