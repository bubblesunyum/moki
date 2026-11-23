import type { DocItem, DocSource } from '../../../../../../../packages/protocol/src/index'

/* Row glyph for a Docs row: the doc's own emoji (the Notion page icon)
 * when the row carries one, else the source's official brand mark. The
 * marks below inline the vendored originals in ui/brand/ (Drive's 2020
 * icon, Notion's app icon, Craft's standalone logo) as JSX — the
 * renderer has no SVG loader, so this file is the renderable copy and
 * the ui/brand/*.svg files are the provenance audit trail. Keep the two
 * in sync: same viewBox, same path data, same var(--moki-doc-*) fills
 * (official palette values live in ui/tokens.css; no raw hex here).
 *
 * A Notion image/URL icon never reaches `DocItem.icon` (the helper passes
 * emoji icons only), so the mark here is the honest fallback — no favicon
 * fetching of any kind (a fetched favicon can't carry the per-page emoji
 * anyway: Notion swaps the tab icon client-side). */

const SOURCE_MARK: Record<DocSource, React.JSX.Element> = {
  drive: (
    <svg
      viewBox="0 0 87.3 78"
      className="moki-doc-mark-svg"
      data-testid="doc-mark-svg-drive"
      aria-hidden="true"
    >
      <path
        d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z"
        fill="var(--moki-doc-drive-blue-deep)"
      />
      <path
        d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z"
        fill="var(--moki-doc-drive-green)"
      />
      <path
        d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z"
        fill="var(--moki-doc-drive-red)"
      />
      <path
        d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z"
        fill="var(--moki-doc-drive-green-deep)"
      />
      <path
        d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"
        fill="var(--moki-doc-drive-blue)"
      />
      <path
        d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z"
        fill="var(--moki-doc-drive-yellow)"
      />
    </svg>
  ),
  notion: (
    <svg
      viewBox="0 0 100 100"
      className="moki-doc-mark-svg"
      data-testid="doc-mark-svg-notion"
      aria-hidden="true"
    >
      <path
        d="M6.017 4.313l55.333 -4.087c6.797 -0.583 8.543 -0.19 12.817 2.917l17.663 12.443c2.913 2.14 3.883 2.723 3.883 5.053v68.243c0 4.277 -1.553 6.807 -6.99 7.193L24.467 99.967c-4.08 0.193 -6.023 -0.39 -8.16 -3.113L3.3 79.94c-2.333 -3.113 -3.3 -5.443 -3.3 -8.167V11.113c0 -3.497 1.553 -6.413 6.017 -6.8z"
        fill="var(--moki-doc-notion-face)"
      />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M61.35 0.227l-55.333 4.087C1.553 4.7 0 7.617 0 11.113v60.66c0 2.723 0.967 5.053 3.3 8.167l13.007 16.913c2.137 2.723 4.08 3.307 8.16 3.113l64.257 -3.89c5.433 -0.387 6.99 -2.917 6.99 -7.193V20.64c0 -2.21 -0.873 -2.847 -3.443 -4.733L74.167 3.143c-4.273 -3.107 -6.02 -3.5 -12.817 -2.917zM25.92 19.523c-5.247 0.353 -6.437 0.433 -9.417 -1.99L8.927 11.507c-0.77 -0.78 -0.383 -1.753 1.557 -1.947l53.193 -3.887c4.467 -0.39 6.793 1.167 8.54 2.527l9.123 6.61c0.39 0.197 1.36 1.36 0.193 1.36l-54.933 3.307 -0.68 0.047zM19.803 88.3V30.367c0 -2.53 0.777 -3.697 3.103 -3.893L86 22.78c2.14 -0.193 3.107 1.167 3.107 3.693v57.547c0 2.53 -0.39 4.67 -3.883 4.863l-60.377 3.5c-3.493 0.193 -5.043 -0.97 -5.043 -4.083zm59.6 -54.827c0.387 1.75 0 3.5 -1.75 3.7l-2.91 0.577v42.773c-2.527 1.36 -4.853 2.137 -6.797 2.137 -3.107 0 -3.883 -0.973 -6.21 -3.887l-19.03 -29.94v28.967l6.02 1.363s0 3.5 -4.857 3.5l-13.39 0.777c-0.39 -0.78 0 -2.723 1.357 -3.11l3.497 -0.97v-38.3L30.48 40.667c-0.39 -1.75 0.58 -4.277 3.3 -4.473l14.367 -0.967 19.8 30.327v-26.83l-5.047 -0.58c-0.39 -2.143 1.163 -3.7 3.103 -3.89l13.4 -0.78z"
        fill="var(--moki-doc-notion-tile)"
      />
    </svg>
  ),
  craft: (
    <svg
      viewBox="0 0 299 300"
      className="moki-doc-mark-svg"
      data-testid="doc-mark-svg-craft"
      aria-hidden="true"
    >
      <path
        d="M137.879 300L137.875 300.001C62.3239 300.001 0.966154 239.232 0.0117188 163.908L2.56478e-10 162.126H137.879V300Z"
        fill="var(--moki-doc-craft-navy)"
      />
      <path
        d="M137.879 0.000976562L137.875 0C61.729 6.6569e-06 0.000194275 61.729 0 137.875L2.56478e-10 137.878L137.879 137.878L137.879 0.000976562Z"
        fill="var(--moki-doc-craft-pink)"
      />
      <path
        d="M160.558 137.882L160.561 137.883C236.707 137.882 298.436 76.1537 298.436 0.00758561V0.00563248L160.558 0.00562043L160.558 137.882Z"
        fill="var(--moki-doc-craft-blue)"
      />
      <path
        d="M160.558 162.124L160.561 162.123C236.112 162.123 297.471 222.891 298.426 298.216L298.436 299.998H160.558V162.124Z"
        fill="var(--moki-doc-craft-navy)"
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
