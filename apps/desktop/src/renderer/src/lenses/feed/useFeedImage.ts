import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { ThreadSummary } from '../../../../../../../packages/protocol/src/index'
import { useRpcQuery } from '../../rpc/hooks'

/* Minimum decoded dimensions worth showing in a card well. Below this a
 * candidate is a tracker, spacer, or icon — psymail's floor is 120px for
 * both hero and thumbnail; the feed's thumb well is smaller so 100px keeps
 * quality without dropping every small-but-real photo. */
export const MIN_FEED_IMAGE_DIMENSION = 100

const TRACKER_MARKERS = [
  'track',
  'pixel',
  'beacon',
  '/open',
  'wf/open',
  'spacer',
  '1x1',
  '/o/',
  'email-open'
]

const LOGO_MARKERS = ['logo', 'masthead', 'wordmark', 'brandmark', '/header', '-header']

export function isLikelyTracker(src: string): boolean {
  const lower = src.toLowerCase()
  return TRACKER_MARKERS.some((marker) => lower.includes(marker))
}

export function isLogoNamed(src: string): boolean {
  const lower = src.toLowerCase()
  return LOGO_MARKERS.some((m) => lower.includes(m))
}

/* Ordered candidate preview images: an explicit og:image first, then body
 * <img> sources in order (minus obvious trackers), deduped. Mirrors
 * psymail's EmailContent.previewImages — the first body image is often a
 * header logo, so callers prefer non-logo names and probe dimensions. */
export function extractFeedImageUrls(html: string): string[] {
  const urls: string[] = []
  const seen = new Set<string>()
  const add = (raw: string): void => {
    const trimmed = raw.trim()
    if (!/^https?:\/\//i.test(trimmed)) return
    if (seen.has(trimmed)) return
    seen.add(trimmed)
    urls.push(trimmed)
  }
  const ogMatch =
    html.match(/<meta[^>]+og:image[^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+og:image/i)
  if (ogMatch?.[1] !== undefined) add(ogMatch[1])
  const imgPattern = /<img[^>]+src=["']([^"']+)["']/gi
  let match: RegExpExecArray | null
  while ((match = imgPattern.exec(html)) !== null) {
    const src = match[1]
    if (src !== undefined && !isLikelyTracker(src)) add(src)
  }
  return urls
}

function probeImage(src: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    try {
      const image = new Image()
      image.onload = () => {
        resolve({ width: image.naturalWidth, height: image.naturalHeight })
      }
      image.onerror = () => resolve(null)
      image.referrerPolicy = 'no-referrer'
      image.src = src
    } catch {
      resolve(null)
    }
  })
}

/* True once the element nears the viewport (400px lookahead, the
 * InfiniteList margin). Cards enrich only then: mounting the feed must not
 * fire a mail.getThread plus image probes for every listed thread the user
 * never scrolls to — email images previously direct-loaded only for the
 * thread the user opened. Without IntersectionObserver (tests) everything
 * counts as near. */
export function useNearViewport<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null)
  const [near, setNear] = useState(
    () => typeof IntersectionObserver === 'undefined'
  )
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const el = ref.current
    if (el == null) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true)
      },
      { rootMargin: '400px 0px' }
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [])
  return [ref, near]
}

/* The first candidate worth showing, newest message first. Probes dimensions
 * so a 1px tracker never becomes a hero; logo-named files are skipped when a
 * non-logo alternative exists (psymail parity: logos read as graphics, not
 * editorial photos). Returns null while probing, when disabled, or when
 * nothing qualifies — callers keep the gradient. */
export function useFeedImage(thread: ThreadSummary, enabled = true): string | null {
  const query = useRpcQuery(
    'mail.getThread',
    { account: thread.account, id: thread.id },
    { staleTime: 5 * 60_000, retry: false, enabled }
  )
  const candidates = useMemo(() => {
    const detail = query.data
    if (detail == null) return []
    const ordered = [...detail.messages].sort(
      (a, b) => Date.parse(b.date) - Date.parse(a.date)
    )
    const urls: string[] = []
    const seen = new Set<string>()
    for (const message of ordered) {
      if (message.html == null || message.html.trim() === '') continue
      for (const url of extractFeedImageUrls(message.html)) {
        if (seen.has(url)) continue
        seen.add(url)
        urls.push(url)
        if (urls.length >= 12) break
      }
      if (urls.length >= 12) break
    }
    // Prefer non-logo candidates, then fall back to any (still probed).
    const nonLogo = urls.filter((url) => !isLogoNamed(url))
    return [...nonLogo, ...urls.filter((url) => isLogoNamed(url))].slice(0, 6)
  }, [query.data])

  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => {
    if (candidates.length === 0) {
      setPicked(null)
      return
    }
    let live = true
    void (async () => {
      for (const src of candidates) {
        const size = await probeImage(src)
        if (!live) return
        if (
          size != null &&
          size.width >= MIN_FEED_IMAGE_DIMENSION &&
          size.height >= MIN_FEED_IMAGE_DIMENSION
        ) {
          setPicked(src)
          return
        }
      }
      if (live) setPicked(null)
    })()
    return () => {
      live = false
    }
  }, [candidates.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps -- candidates is derived; join keeps the dep stable

  return picked
}
