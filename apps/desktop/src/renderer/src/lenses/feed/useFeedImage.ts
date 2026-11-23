import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { ThreadSummary } from '../../../../../../../packages/protocol/src/index'
import { useRpcQuery } from '../../rpc/hooks'

/* Minimum decoded dimensions worth showing in a thumbnail well. Below this a
 * candidate is a tracker, spacer, or icon — psymail's floor is 120px for both
 * hero and thumbnail; the feed's thumb well is smaller so 100px keeps
 * quality without dropping every small-but-real photo. */
export const MIN_FEED_IMAGE_DIMENSION = 100

/* psymail's hero gate (FeedEnricher.isHeroWorthy): a hero is a reasonably
 * large landscape photograph. The pixel survey psymail runs (edge
 * transparency, variance) can't run here — a cross-origin image taints any
 * canvas it enters, so the renderer only ever sees naturalWidth/Height —
 * and these gates carry that share of the judgment instead. */
export const HERO_MIN_WIDTH = 400
export const HERO_MIN_ASPECT = 1.2
export const HERO_MAX_ASPECT = 3.2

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

/* What names an ad. psymail's extractor regularly crowned a newsletter's
 * sponsored slot — a real photograph, so nothing about its pixels reads as
 * an ad — so the judgment moves to the one place ads still declare
 * themselves: the words of the URL, the alt text, and the link the image
 * rides in (ad networks and utm_medium). */
/* What names an ad, by where it appears. A URL naming itself an ad slot
 * (banner, promo, /ads/) is a strong signal — no editorial photo calls
 * itself that. Alt text is the opposite: captions use "banner" and "promo"
 * as ordinary words ("protesters carry a banner"), so only words that
 * declare the image bought — sponsored, advertisement — count there. */
const AD_URL_MARKERS = ['advertis', '/ads/', 'banner', 'promo', 'sponsor']
const AD_ALT_PATTERN = /\b(?:sponsor(?:ed|ing)?|advertisement|advert)\b/i

const AD_NETWORKS = [
  'doubleclick',
  'googlesyndication',
  'taboola',
  'outbrain',
  'criteo',
  'adform',
  'adnxs',
  'adsrv'
]

/* utm_medium values a send tool writes on a bought placement, never on the
 * newsletter's own imagery. */
const AD_UTM_MEDIUMS = ['ad', 'ads', 'cpc', 'nat_ad', 'paid', 'sponsor', 'sponsored']

export function isLikelyTracker(src: string): boolean {
  const lower = src.toLowerCase()
  return TRACKER_MARKERS.some((marker) => lower.includes(marker))
}

export function isLogoNamed(src: string): boolean {
  const lower = src.toLowerCase()
  return LOGO_MARKERS.some((m) => lower.includes(m))
}

/* True when the candidate's own words name it an ad. The src is read as a
 * path (substring markers); the alt only as declarations (word-boundary
 * pattern), because captions borrow the same words innocently. The
 * enclosing anchor's href only when the image rides in one, because that
 * is where an ad still has to tell the click where it goes. */
export function isAdLikely(src: string, alt = '', href: string | null = null): boolean {
  const lowerSrc = src.toLowerCase()
  if (AD_URL_MARKERS.some((m) => lowerSrc.includes(m))) return true
  if (AD_ALT_PATTERN.test(alt)) return true
  if (href != null) {
    const lowerHref = href.toLowerCase()
    if (AD_NETWORKS.some((n) => lowerHref.includes(n))) return true
    const utm = /utm_medium=([a-z0-9_-]+)/.exec(lowerHref)
    if (utm != null && AD_UTM_MEDIUMS.includes(utm[1] ?? '')) return true
  }
  return false
}

export interface ImageCandidate {
  url: string
  alt: string
  href: string | null
}

interface AnchorOpen {
  end: number
  href: string
}

/* The href of the anchor an <img> rides in, if any: the last anchor opened
 * before it with no close between. Both opens and closes are collected
 * case-insensitively — mailers uppercase their tags freely, and a
 * missed </A> would poison every image after the ad that closed it. */
function enclosingAnchorHref(anchors: AnchorOpen[], closes: number[], imgStart: number): string | null {
  let open: AnchorOpen | undefined
  for (const anchor of anchors) {
    if (anchor.end <= imgStart) open = anchor
    else break
  }
  if (open == null) return null
  let low = 0
  let high = closes.length - 1
  let close = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    const at = closes[mid]
    if (at === undefined) break
    if (at <= imgStart) {
      close = at
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return close >= open.end ? null : open.href
}

/* Attribute values in all three spellings mailers write them: double,
 * single and unquoted. */
const SRC_ATTR = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
const ALT_ATTR = /\salt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i

function attributeOf(tag: string, pattern: RegExp): string | null {
  const match = pattern.exec(tag)
  if (match == null) return null
  return match[1] ?? match[2] ?? match[3] ?? ''
}

/* Ordered candidate preview images with the context that names ads: an
 * explicit og:image first, then body <img> sources in order (minus obvious
 * trackers), deduped. Mirrors psymail's EmailContent.previewImages — the
 * first body image is often a header logo, so the picking gates below
 * carry that judgment, not the order. */
export function extractFeedImageCandidates(html: string): ImageCandidate[] {
  const candidates: ImageCandidate[] = []
  const byUrl = new Map<string, ImageCandidate>()
  const add = (url: string, alt: string, href: string | null): void => {
    const trimmed = url.trim()
    if (!/^https?:\/\//i.test(trimmed)) return
    const existing = byUrl.get(trimmed)
    if (existing == null) {
      const candidate: ImageCandidate = { url: trimmed, alt, href }
      byUrl.set(trimmed, candidate)
      candidates.push(candidate)
      return
    }
    /* A duplicate seen apart from its ad context is the real use of the
     * image: the same creative rides the sponsored slot and the story, and
     * the clean occurrence must survive the poisoned first one. */
    if (isAdLikely(existing.url, existing.alt, existing.href) && !isAdLikely(trimmed, alt, href)) {
      byUrl.set(trimmed, { url: trimmed, alt, href })
      const index = candidates.findIndex((c) => c.url === trimmed)
      if (index >= 0) candidates[index] = { url: trimmed, alt, href }
    }
  }
  const ogMatch =
    html.match(/<meta[^>]+og:image[^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+og:image/i)
  if (ogMatch?.[1] !== undefined) add(ogMatch[1], '', null)
  const anchors: AnchorOpen[] = []
  const anchorPattern = /<a\s[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))[^>]*>/gi
  for (let match = anchorPattern.exec(html); match !== null; match = anchorPattern.exec(html)) {
    const href = match[1] ?? match[2] ?? match[3]
    if (href !== undefined) {
      anchors.push({ end: match.index + match[0].length, href })
    }
  }
  const closes: number[] = []
  const closePattern = /<\/a\s*>/gi
  for (let match = closePattern.exec(html); match !== null; match = closePattern.exec(html)) {
    closes.push(match.index + match[0].length)
  }
  const imgTagPattern = /<img\b[^>]*>/gi
  for (let match = imgTagPattern.exec(html); match !== null; match = imgTagPattern.exec(html)) {
    const tag = match[0]
    const src = attributeOf(tag, SRC_ATTR)
    if (src == null || isLikelyTracker(src)) continue
    add(src, attributeOf(tag, ALT_ATTR) ?? '', enclosingAnchorHref(anchors, closes, match.index))
  }
  return candidates
}

/* The candidate URLs worth probing: the extraction above minus ad
 * creatives. This is the improvement over psymail — its picker crowned
 * sponsored-slot photos because nothing in an ad's pixels reads as an ad. */
export function extractFeedImageUrls(html: string): string[] {
  return extractFeedImageCandidates(html)
    .filter((c) => !isAdLikely(c.url, c.alt, c.href))
    .map((c) => c.url)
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

/* psymail's hero gate, renderer edition (FeedEnricher.isHeroWorthy): a
 * reasonably large landscape photograph, never logo-named. Its pixel survey
 * (flat graphics, transparent edges) is unreachable cross-origin, so the
 * aspect gate does that work instead — a wide flat logo is exactly what
 * fails it. Animated GIFs are left out: in mail they are banners. */
export function isHeroWorthy(src: string, size: { width: number; height: number }): boolean {
  if (isLogoNamed(src)) return false
  if (src.toLowerCase().includes('.gif')) return false
  if (size.width < HERO_MIN_WIDTH) return false
  const aspect = size.width / Math.max(size.height, 1)
  return aspect >= HERO_MIN_ASPECT && aspect <= HERO_MAX_ASPECT
}

/* The first candidate worth showing, newest message first. Walks them in
 * order like psymail's pickImage: the first image that passes the hero gate
 * wins outright; while walking, the first decent non-logo thumbnail is
 * remembered as the fallback. Logos are never picked on their own — a
 * blown-up, cut-off wordmark was the feed's worst frame, and the sender
 * gradient beneath reads better than one. Returns null while probing, when
 * disabled, or when nothing qualifies — callers keep the gradient. */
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
        if (urls.length >= 6) break
      }
      if (urls.length >= 6) break
    }
    return urls
  }, [query.data])

  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => {
    if (candidates.length === 0) {
      setPicked(null)
      return
    }
    let live = true
    void (async () => {
      let thumb: string | null = null
      for (const src of candidates) {
        const size = await probeImage(src)
        if (!live) return
        if (size != null && isHeroWorthy(src, size)) {
          setPicked(src)
          return
        }
        if (
          thumb == null &&
          size != null &&
          !isLogoNamed(src) &&
          size.width >= MIN_FEED_IMAGE_DIMENSION &&
          size.height >= MIN_FEED_IMAGE_DIMENSION
        ) {
          thumb = src
        }
      }
      if (live) setPicked(thumb)
    })()
    return () => {
      live = false
    }
  }, [candidates.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps -- candidates is derived; join keeps the dep stable

  return picked
}
