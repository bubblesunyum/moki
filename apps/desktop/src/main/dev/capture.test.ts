import { describe, expect, it } from 'vitest'
import {
  captureSelectionFromEnv,
  captureSelectionQuery,
  runVisibility,
  withCaptureSelection,
  type RunVisibility
} from './capture'

/* Dev launches must never take the user's focus: see runVisibility's comment.
 * These cases pin the policy, not Electron — the wiring is proven by a live
 * capture whose log reports the window's focus state. */
describe('runVisibility', () => {
  it.each<[string, NodeJS.ProcessEnv, boolean, RunVisibility]>([
    ['packaged launches focus', {}, true, 'focused'],
    ['packaged launches focus even with capture knobs', { MOKI_CAPTURE: '/tmp/a.png' }, true, 'focused'],
    ['a capture run stays hidden', { MOKI_CAPTURE: '/tmp/a.png' }, false, 'hidden'],
    ['an interactive dev launch shows inactive', {}, false, 'inactive'],
    ['MOKI_VISIBLE=1 puts a capture on screen', { MOKI_CAPTURE: '/tmp/a.png', MOKI_VISIBLE: '1' }, false, 'inactive'],
    ['an empty MOKI_CAPTURE is not a capture run', { MOKI_CAPTURE: '' }, false, 'inactive']
  ])('%s', (_name, env, isPackaged, expected) => {
    expect(runVisibility(env, isPackaged)).toBe(expected)
  })
})

/* The startup-URL channel carries capture knobs main adds: env names in,
 * query keys out, mirroring mokiFeedPeek. */
describe('captureSelection', () => {
  it('reads atlas knobs from the env', () => {
    const selection = captureSelectionFromEnv({
      MOKI_ATLAS_DETAIL: 'row-1',
      MOKI_ATLAS_HOVER: ' row-2 ',
      MOKI_ATLAS_AREA: ' Design '
    })
    expect(selection.atlasDetail).toBe('row-1')
    expect(selection.atlasHover).toBe('row-2')
    expect(selection.atlasArea).toBe('Design')
  })

  it('blank atlas knobs stay unset', () => {
    const selection = captureSelectionFromEnv({ MOKI_ATLAS_DETAIL: '   ' })
    expect(selection.atlasDetail).toBeUndefined()
  })

  it('carries atlas knobs onto the startup URL and query', () => {
    const selection = captureSelectionFromEnv({ MOKI_ATLAS_DETAIL: 'row-1' })
    expect(withCaptureSelection('https://localhost/', selection)).toContain('mokiAtlasDetail=row-1')
    expect(captureSelectionQuery(selection)).toEqual({ mokiAtlasDetail: 'row-1' })
  })

  it('carries the atlas area knob onto the startup URL and query', () => {
    const selection = captureSelectionFromEnv({ MOKI_ATLAS_AREA: 'Design' })
    expect(withCaptureSelection('https://localhost/', selection)).toContain('mokiAtlasArea=Design')
    expect(captureSelectionQuery(selection)).toEqual({ mokiAtlasArea: 'Design' })
  })

  it('leaves the URL untouched with no selection', () => {
    const selection = captureSelectionFromEnv({})
    expect(withCaptureSelection('https://localhost/', selection)).toBe('https://localhost/')
    expect(captureSelectionQuery(selection)).toEqual({})
  })
})
