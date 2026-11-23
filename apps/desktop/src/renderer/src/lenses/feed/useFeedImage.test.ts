import { describe, expect, it } from 'vitest'
import {
  extractFeedImageUrls,
  isAdLikely,
  isHeroWorthy,
  isLikelyTracker,
  isLogoNamed
} from './useFeedImage'

describe('feedImages', () => {
  it('prefers og:image over body images', () => {
    const html =
      '<meta property="og:image" content="https://example.com/hero.jpg">' +
      '<img src="https://example.com/body.jpg">'
    expect(extractFeedImageUrls(html)[0]).toBe('https://example.com/hero.jpg')
  })

  it('drops trackers, spacers and non-http sources', () => {
    const html = [
      '<img src="https://example.com/track/open?x=1">',
      '<img src="https://example.com/spacer.gif">',
      '<img src="https://example.com/1x1.png">',
      '<img src="data:image/png;base64,aaa">',
      '<img src="https://example.com/real.jpg">'
    ].join('')
    expect(extractFeedImageUrls(html)).toEqual(['https://example.com/real.jpg'])
  })

  it('dedupes repeat urls', () => {
    const html =
      '<img src="https://example.com/a.jpg"><img src="https://example.com/a.jpg">'
    expect(extractFeedImageUrls(html)).toEqual(['https://example.com/a.jpg'])
  })

  it('flags trackers and logo names', () => {
    expect(isLikelyTracker('https://example.com/email-open/x')).toBe(true)
    expect(isLikelyTracker('https://example.com/photo.jpg')).toBe(false)
    expect(isLogoNamed('https://example.com/assets/logo.png')).toBe(true)
    expect(isLogoNamed('https://example.com/assets/masthead-2x.jpg')).toBe(true)
    expect(isLogoNamed('https://example.com/photos/bowl.jpg')).toBe(false)
  })

  it('drops ad creatives their own words name', () => {
    // psymail crowned sponsored slots like this one — a real photograph,
    // so only its alt text and link say what it is.
    const html =
      '<a href="https://partner.example.com/click"><img src="https://cdn.example.com/slot.jpg" alt="Sponsored by Field Notes"></a>' +
      '<a href="https://example.com/read-more"><img src="https://cdn.example.com/story.jpg"></a>'
    expect(extractFeedImageUrls(html)).toEqual(['https://cdn.example.com/story.jpg'])
  })

  it('drops images riding links to ad networks or bought utm_medium', () => {
    const html =
      '<a href="https://example.com/go?utm_medium=ad"><img src="https://cdn.example.com/a.jpg"></a>' +
      '<a href="https://outbrain.example.com/w"><img src="https://cdn.example.com/b.jpg"></a>' +
      '<img src="https://cdn.example.com/c.jpg">'
    expect(extractFeedImageUrls(html)).toEqual(['https://cdn.example.com/c.jpg'])
  })

  it('flags ads by url, alt and link', () => {
    expect(isAdLikely('https://cdn.example.com/promo-banner.png')).toBe(true)
    expect(isAdLikely('https://cdn.example.com/photo.jpg', 'Advertisement')).toBe(true)
    expect(isAdLikely('https://cdn.example.com/photo.jpg', '', 'https://x.example.com/go?utm_medium=cpc')).toBe(true)
    expect(isAdLikely('https://cdn.example.com/photo.jpg')).toBe(false)
    expect(isAdLikely('https://cdn.example.com/photo.jpg', 'A bowl of oranges', 'https://example.com/story')).toBe(false)
  })

  it('keeps editorial captions that borrow ad words', () => {
    // "banner" and "promo" name ad slots in URLs but ordinary things in a
    // caption — only declarations (Sponsored, Advertisement) disqualify.
    const html =
      '<img src="https://cdn.example.com/photo.jpg" alt="Protesters carry a banner through downtown">' +
      '<img src="https://cdn.example.com/art.jpg" alt="Promo artwork for the new album">'
    expect(extractFeedImageUrls(html)).toEqual([
      'https://cdn.example.com/photo.jpg',
      'https://cdn.example.com/art.jpg'
    ])
  })

  it('stops an ad anchor from poisoning the images after it', () => {
    // Uppercase tags are legal mailer output; a missed </A> would hand the
    // ad's link to every image below it.
    const html =
      '<A HREF="https://partner.example.com/go?utm_medium=cpc"><IMG SRC="https://cdn.example.com/slot.jpg"></A>' +
      '<IMG SRC="https://cdn.example.com/story.jpg">'
    expect(extractFeedImageUrls(html)).toEqual(['https://cdn.example.com/story.jpg'])
  })

  it('reads unquoted attribute values', () => {
    const html =
      '<img src=https://cdn.example.com/story.jpg alt="Cover photo">' +
      '<a href=https://partner.example.com/go?utm_medium=ad><img src="https://cdn.example.com/slot.jpg"></a>'
    expect(extractFeedImageUrls(html)).toEqual(['https://cdn.example.com/story.jpg'])
  })

  it('prefers the clean occurrence of a duplicate the ad slot also uses', () => {
    // The same creative can ride the sponsored slot and the story; the
    // first-seen context must not decide which copy survives.
    const html =
      '<a href="https://partner.example.com/go?utm_medium=ad"><img src="https://cdn.example.com/x.jpg"></a>' +
      '<img src="https://cdn.example.com/x.jpg" alt="The story artwork">'
    expect(extractFeedImageUrls(html)).toEqual(['https://cdn.example.com/x.jpg'])
  })

  it('crowns heroes by the psymail gate: large, landscape, not logo, not gif', () => {
    expect(isHeroWorthy('https://cdn.example.com/story.jpg', { width: 640, height: 427 })).toBe(true)
    expect(isHeroWorthy('https://cdn.example.com/logo.png', { width: 640, height: 427 })).toBe(false)
    // Too small to fill a card without blowing up.
    expect(isHeroWorthy('https://cdn.example.com/story.jpg', { width: 300, height: 200 })).toBe(false)
    // Banner-flat and square are graphics, not editorial photos.
    expect(isHeroWorthy('https://cdn.example.com/story.jpg', { width: 900, height: 100 })).toBe(false)
    expect(isHeroWorthy('https://cdn.example.com/story.jpg', { width: 640, height: 640 })).toBe(false)
    // In mail a gif is an animated ad banner.
    expect(isHeroWorthy('https://cdn.example.com/story.gif', { width: 640, height: 427 })).toBe(false)
  })
})
