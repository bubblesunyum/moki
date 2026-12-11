import type { DistrictForm } from '../../atlasAreas'

/* The roofline contract: buildings.ts fills every massing to exactly its
 * box height (fillHeight stretches each silhouette to h), so the beacon
 * dot, the callout leader tip and the overlay all share one pure height —
 * no geometry building to ask it. The labels worker imports both. */

/** How far the waiting beacon floats above the roofline. */
export const BEACON_LIFT = 0.6

/** Roofline height for a part's box: always the full height, whatever the
 * form — the form argument keeps the per-district contract explicit for
 * future silhouettes that stop short. */
export function roofTop(_form: DistrictForm, b: { h: number }): number {
  return b.h
}
