import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { DocItem, DocSource } from '../../../../../../../packages/protocol/src/index'
import { DOC_SOURCES } from './fixtures'
import { DocMark, SourceMark } from './DocMark'

afterEach(() => {
  cleanup()
})

/* Minimal row per source: no icon, so the source mark is the fallback. */
function bareDoc(source: DocSource): DocItem {
  return {
    id: `${source}-row`,
    title: `${source} title`,
    source,
    updatedAt: new Date().toISOString(),
    openUrl: `https://example.com/${source}`
  }
}

describe('SourceMark', () => {
  it.each(DOC_SOURCES)('renders the vendored %s brand svg', (source) => {
    render(<SourceMark source={source} />)
    const svg = screen.getByTestId(`doc-mark-svg-${source}`)
    expect(svg.tagName.toLowerCase()).toBe('svg')
    expect(svg.getAttribute('class')).toBe('moki-doc-mark-svg')
  })

  it('renders the official Drive palette fills', () => {
    const { container } = render(<SourceMark source="drive" />)
    const fills = [...container.querySelectorAll('path')].map((p) => p.getAttribute('fill'))
    expect(fills).toEqual([
      'var(--moki-doc-drive-blue-deep)',
      'var(--moki-doc-drive-green)',
      'var(--moki-doc-drive-red)',
      'var(--moki-doc-drive-green-deep)',
      'var(--moki-doc-drive-blue)',
      'var(--moki-doc-drive-yellow)'
    ])
  })

  it('renders the official Notion tile + face', () => {
    const { container } = render(<SourceMark source="notion" />)
    const fills = [...container.querySelectorAll('path')].map((p) => p.getAttribute('fill'))
    expect(fills).toEqual(['var(--moki-doc-notion-face)', 'var(--moki-doc-notion-tile)'])
  })

  it('renders the official Craft petal colors', () => {
    const { container } = render(<SourceMark source="craft" />)
    const fills = [...container.querySelectorAll('path')].map((p) => p.getAttribute('fill'))
    expect(fills).toEqual([
      'var(--moki-doc-craft-navy)',
      'var(--moki-doc-craft-pink)',
      'var(--moki-doc-craft-blue)',
      'var(--moki-doc-craft-navy)'
    ])
  })
})

describe('DocMark', () => {
  it('prefers the doc emoji over the brand mark', () => {
    const { container } = render(<DocMark doc={{ ...bareDoc('notion'), icon: '🗺️' }} />)
    expect(container.querySelector('.moki-doc-mark-emoji')?.textContent).toBe('🗺️')
    expect(container.querySelector('svg.moki-doc-mark-svg')).toBeNull()
  })

  it.each(DOC_SOURCES)('falls back to the %s brand mark without an icon', (source) => {
    const { container } = render(<DocMark doc={bareDoc(source)} />)
    expect(container.querySelector('.moki-doc-mark-emoji')).toBeNull()
    expect(container.querySelector(`svg.moki-doc-mark-svg[data-testid="doc-mark-svg-${source}"]`)).not.toBeNull()
  })

  it('falls back to the brand mark on an empty icon', () => {
    const { container } = render(<DocMark doc={{ ...bareDoc('drive'), icon: '' }} />)
    expect(container.querySelector('svg.moki-doc-mark-svg')).not.toBeNull()
  })
})
