import type { DocItem, DocSource } from '../../../../../../../packages/protocol/src/index'

/* Row glyph for a Docs row: the doc's own emoji (the Notion page icon)
 * when the row carries one, else the source's mark. The marks are
 * hand-drawn 18px simplifications of the brand identities — Drive's
 * tricolour wedge triangle, Notion's tile N, Craft's hexagonal ribbon C —
 * so the list reads offline, in fixtures and captures, with no favicon
 * fetch (a fetched favicon can't carry the per-page emoji anyway: Notion
 * swaps the tab icon client-side). Brand fills come from tokens.css.
 *
 * A Notion image/URL icon never reaches `DocItem.icon` (the helper passes
 * emoji icons only), so the mark here is the honest fallback. */

const SOURCE_MARK: Record<DocSource, React.JSX.Element> = {
  drive: (
    <svg viewBox="0 0 18 18" className="moki-doc-mark-svg" aria-hidden="true">
      {/* Left wedge, bottom wedge, right wedge — green/yellow/blue. */}
      <path d="M2.5 3.5 L7.2 9.3 L9 16 Z" fill="var(--moki-doc-drive-green)" />
      <path d="M7.2 9.3 L10.8 9.3 L9 16 Z" fill="var(--moki-doc-drive-yellow)" />
      <path d="M15.5 3.5 L10.8 9.3 L9 16 Z" fill="var(--moki-doc-drive-blue)" />
    </svg>
  ),
  notion: (
    <svg viewBox="0 0 18 18" className="moki-doc-mark-svg" aria-hidden="true">
      {/* Dark tile, white N — the hairline keeps the tile visible on the
       * app's dark glass. */}
      <rect
        x="1"
        y="1"
        width="16"
        height="16"
        rx="3.5"
        fill="var(--moki-doc-notion-tile)"
        stroke="var(--moki-divider-line)"
        strokeWidth="1"
      />
      <path
        d="M5.5 13V5l7 8V5"
        fill="none"
        stroke="var(--moki-doc-notion-n)"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ),
  craft: (
    <svg viewBox="0 0 18 18" className="moki-doc-mark-svg" aria-hidden="true">
      {/* Hexagonal ribbon C, open to the right. */}
      <path
        d="M13.6 5.3 L9 2.6 L4.4 5.3 V12.7 L9 15.4 L13.6 12.7"
        fill="none"
        stroke="var(--moki-doc-craft-violet)"
        strokeWidth="2.6"
        strokeLinecap="butt"
        strokeLinejoin="miter"
      />
    </svg>
  )
}

export function SourceMark({ source }: { source: DocSource }): React.JSX.Element {
  return (
    <span className="moki-doc-mark" aria-hidden="true">
      {SOURCE_MARK[source]}
    </span>
  )
}

export function DocMark({ doc }: { doc: DocItem }): React.JSX.Element {
  /* Truthy covers absent, null and empty — any of those falls back to
   * the source mark rather than rendering an empty glyph cell. */
  if (doc.icon) {
    return (
      <span className="moki-doc-mark moki-doc-mark-emoji" aria-hidden="true">
        {doc.icon}
      </span>
    )
  }
  return <SourceMark source={doc.source} />
}
