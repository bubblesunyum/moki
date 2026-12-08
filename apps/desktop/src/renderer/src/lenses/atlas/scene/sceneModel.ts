import { districtForm, roadTrafficLevel } from '../atlasAreas'
import type { AtlasAreaGraph } from '../atlasAreas'
import type { SceneLink, SceneModel, SceneRoad } from './contract'

/* Graph → scene: districts with per-part light state, roads with traffic,
 * part-level dependency links. The graph carries the lit ids (activeIds),
 * so this stays a pure reshape — no Notion rows in the scene. */

export function buildSceneModel(graph: AtlasAreaGraph, activityKnown: boolean): SceneModel {
  const active = new Set(graph.activeIds)
  const activeByArea = new Map(graph.areas.map((area) => [area.name, area.activeCount]))
  const districts = graph.areas.map((area) => ({
    name: area.name,
    slug: area.slug,
    form: districtForm(area.name),
    bucket: area.bucket,
    decisionCount: area.decisionCount,
    buildings: area.tiles.map((tile) => ({
      id: tile.id,
      bucket: tile.bucket,
      blocked: tile.blocked,
      active: activityKnown ? active.has(tile.id) : null
    }))
  }))

  const roads: SceneRoad[] = graph.edges.map((edge) => {
    const key = `${edge.from}>${edge.to}`
    const busy = (activeByArea.get(edge.from) ?? 0) + (activeByArea.get(edge.to) ?? 0)
    return {
      key,
      from: edge.from,
      to: edge.to,
      critical: graph.criticalEdges.includes(key),
      traffic: activityKnown ? roadTrafficLevel(busy) : 'trickle'
    }
  })
  roads.sort((a, b) => a.key.localeCompare(b.key))

  const links: SceneLink[] = []
  for (const area of graph.areas) {
    for (const tile of area.tiles) {
      for (const dep of tile.depIds) links.push({ from: dep, to: tile.id })
    }
  }
  links.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))

  return { districts, roads, links }
}
