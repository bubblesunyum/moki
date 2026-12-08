import type { DistrictForm } from '../atlasAreas'

/* Slot placement per district form: rows, grids and rings sized from
 * real footprints with 2+ units between them, deterministic from seeds. */

interface Slot {
  x: number
  z: number
}

/* Footprint (w, d) per slot, deterministic from the seed. Real sizes:
 * towers stand ~7-8 wide, halls stretch, houses stay small. */
export function footprint(form: DistrictForm, count: number, seed: number, index: number): { w: number; d: number } {
  switch (form) {
    case 'tower':
      return { w: 7 + seed * 1, d: 7 + (1 - seed) * 1 }
    case 'cluster':
      return { w: 7 + seed * 2, d: 7 + (1 - seed) * 2 }
    case 'factory': {
      const w = count <= 1 ? 20 : Math.max(8, 22 - count * 1.5)
      return { w, d: 9 }
    }
    case 'houses':
      return { w: 6 + seed * 1, d: 6 + (1 - seed) * 1 }
    case 'compound':
      if (index === 0) return { w: 15, d: 8 }
      return { w: 6 + seed * 1, d: 6 + (1 - seed) * 1 }
    default:
      return { w: 7, d: 7 }
  }
}

/* Overlap-free by construction with 2+ units between footprints: rows,
 * grids and rings sized from the largest footprint, jitter inside cells. */
export function slotsFor(form: DistrictForm, count: number, seeds: number[]): Slot[] {
  switch (form) {
    case 'tower': {
      // Compact grid past a pair: rows of two keep the fixture pair
      // pixel-identical (10-unit columns, jittered rows); wider counts
      // wrap to a grid instead of running one row across the city.
      const cols = count <= 2 ? Math.max(1, count) : Math.ceil(Math.sqrt(count))
      const rows = Math.max(1, Math.ceil(count / cols))
      return seeds.map((seed, index) => {
        const col = index % cols
        const row = Math.floor(index / cols)
        const inRow = Math.min(cols, count - row * cols)
        return {
          x: (col - (inRow - 1) / 2) * 10,
          z: (row - (rows - 1) / 2) * 12 + (seed - 0.5) * 2
        }
      })
    }
    case 'factory': {
      const w = count <= 1 ? 20 : Math.max(8, 22 - count * 1.5)
      const step = w + 4
      // Pairs stay in one row; longer halls wrap to two file rows so a
      // four-hall Engineering stops cutting into its neighbour.
      if (count <= 2) {
        return seeds.map((seed, index) => ({
          x: (index - (count - 1) / 2) * step,
          z: (seed - 0.5) * 2
        }))
      }
      const perRow = Math.ceil(count / 2)
      return seeds.map((seed, index) => {
        const row = Math.floor(index / perRow)
        const col = index % perRow
        const inRow = Math.min(perRow, count - row * perRow)
        return {
          x: (col - (inRow - 1) / 2) * step,
          z: (row - 0.5) * 15 + (seed - 0.5) * 2
        }
      })
    }
    case 'houses': {
      if (count === 1) return [{ x: 0, z: 0 }]
      // Ring around the green, grown until footprints clear by 2 units.
      // Iterative but deterministic: same parts, same ring, every render.
      const place = (ring: number): Slot[] =>
        seeds.map((seed, index) => {
          const angle = (index / count) * Math.PI * 2 + (seed - 0.5) * 0.15
          const radius = ring + (index % 2 === 0 ? 0 : 3.5)
          return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius * 0.85 }
        })
      const sizes = seeds.map((seed) => ({
        w: 6 + seed * 1,
        d: 6 + (1 - seed) * 1
      }))
      let ring = Math.max(9, (count * 9) / (2 * Math.PI))
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const slots = place(ring)
        let clash = false
        for (let i = 0; i < slots.length && !clash; i += 1) {
          for (let j = i + 1; j < slots.length; j += 1) {
            const overlapX = Math.abs(slots[i].x - slots[j].x) < (sizes[i].w + sizes[j].w) / 2 + 2
            const overlapZ = Math.abs(slots[i].z - slots[j].z) < (sizes[i].d + sizes[j].d) / 2 + 2
            if (overlapX && overlapZ) {
              clash = true
              break
            }
          }
        }
        if (!clash) return slots
        ring += 1.5
      }
      return place(ring)
    }
    case 'compound': {
      if (count === 1) return [{ x: 0, z: 0 }]
      // Civic hall at the back, the rest in file rows ahead of it.
      const perRow = 4
      return seeds.map((seed, index) => {
        if (index === 0) return { x: (seed - 0.5) * 2, z: -6 }
        const k = index - 1
        const row = Math.floor(k / perRow)
        const col = k % perRow
        const inRow = Math.min(perRow, count - 1 - row * perRow)
        return {
          x: (col - (inRow - 1) / 2) * 10 + (seed - 0.5) * 1,
          z: 4 + row * 12
        }
      })
    }
    case 'cluster':
    default: {
      const cols = Math.max(1, Math.ceil(Math.sqrt(count)))
      const rows = Math.max(1, Math.ceil(count / cols))
      return seeds.map((seed, index) => {
        const col = index % cols
        const row = Math.floor(index / cols)
        return {
          x: (col - (cols - 1) / 2) * 12 + (seed - 0.5) * 1,
          z: (row - (rows - 1) / 2) * 12 + (0.5 - seed) * 1
        }
      })
    }
  }
}

