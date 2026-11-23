import { describe, expect, it } from 'vitest'
import { runVisibility, type RunVisibility } from './capture'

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
