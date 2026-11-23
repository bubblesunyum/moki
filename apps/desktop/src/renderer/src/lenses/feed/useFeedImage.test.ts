import { describe, expect, it } from 'vitest'
import { extractFeedImageUrls, isLikelyTracker, isLogoNamed } from './useFeedImage'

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
})
