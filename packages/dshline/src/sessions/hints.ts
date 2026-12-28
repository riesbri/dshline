/**
 * Optional Harness projection hints for session-list titles.
 *
 * Harness serves stored projection values through the projection registry, and
 * the registry is optional. Keeping this reader in one small module means
 * dshline consumes the generic Harness service without making it a runtime
 * dependency or teaching the catalog about storage paths. A hint is always
 * provisional; exact title reads remain authoritative.
 * @module dshline/sessions/hints
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-title'
import type { SessionRecord } from '@deepseek-ai/dsh-session-query'
import type { SessionTitleHint } from './model.ts'

/** Read a projected title value without treating null/empty as a title. */
function projectedTitle(values: Readonly<Record<string, unknown>> | undefined): SessionTitleHint | undefined {
  if (values === undefined || !Object.hasOwn(values, 'title')) return undefined
  const title = values.title
  return { title: typeof title === 'string' && title.trim() !== '' ? title : undefined }
}

/**
 * Build a title-hint reader for a Harness context.
 *
 * A cold row's hint comes from the registry's header-only read, which decodes
 * stored rows without opening a log. Harness matches a stored row against the
 * lifecycle identity a `SessionHeader` witnesses and returns nothing at all on a
 * mismatch, so the reader passes the header and nothing else.
 *
 * A row written under an earlier Session format is accepted, because the title
 * is the one value whose text does not change across format versions. Without
 * that, every session written before a format change would lose its hint until it
 * was reopened.
 *
 * A live row may use the attached Session's current projection cells; those are
 * still presented as provisional hints because the metadata listing and the
 * projection observation are separate cuts.
 * @param ctx - the Host context.
 * @returns a per-record hint reader, or undefined when no optional source exists.
 */
export function sessionTitleHints(
  ctx: Context,
): ((record: SessionRecord) => SessionTitleHint | undefined) | undefined {
  const sessions = ctx.get('sessions')
  const projections = ctx.get('sessionProjections')
  const titles = ctx.get('sessionTitle')
  if (projections === undefined && sessions === undefined) return undefined
  return (record: SessionRecord): SessionTitleHint | undefined => {
    try {
      if (record.live) {
        const session = sessions?.get(record.header.id)
        if (session === undefined) return undefined
        const current = titles?.get(session)?.title
        if (current !== undefined && current.trim() !== '') return { title: current }
        return projectedTitle(projections?.getProjections(session, ['title']).values)
      }
      return projectedTitle(
        projections?.getProjectionsFromCache(record.header, ['title'], { acceptLowerFormatVersion: true })?.values,
      )
    } catch {
      // Projection hints are optional presentation. A cache miss or malformed
      // derived row must leave the exact title path intact.
      return undefined
    }
  }
}
