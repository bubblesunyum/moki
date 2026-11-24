import { afterEach } from 'vitest'
import { resetScreenHistory } from './src/shell/screenHistory'

/* The screen-history store deliberately outlives lens mounts (that is what
 * makes each sidebar item keep its own back/forward stack), so every test
 * case starts from a clean ledger. */
afterEach(() => {
  resetScreenHistory()
})
