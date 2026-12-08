import { useMemo, useRef } from 'react'
import { QuietButton, QuietState, Text } from '../../ui'
import { buildAtlasTiles } from './atlasModel'
import { buildAtlasAreas, isActiveRow, isWaitingOnDecisions } from './atlasAreas'
import { GREATER_BETA } from './sources'
import { useAtlasRows } from './useAtlasRows'
import { useAtlasViewport } from './useAtlasViewport'
import { useAtlasSelection } from './useAtlasSelection'
import { useAtlasOverlay } from './useAtlasOverlay'
import { AtlasStage } from './scene/AtlasStage'
import { buildSceneModel } from './scene/sceneModel'
import { createAnchorFeed, type AnchorSink } from './scene/anchors'
import type { SceneView } from './scene/contract'
import { AtlasCallouts } from './overlay/AtlasCallouts'
import { AtlasHud } from './overlay/AtlasHud'
import { AtlasKey } from './overlay/AtlasKey'
import { ATLAS_PANEL_WIDTH, AtlasPanel } from './overlay/AtlasPanel'
import './AtlasLens.css'

/* Atlas lens: a real-time 3D city over a Notion database. The stage fills
 * the lens and melts into its ground — the header lives in the HUD over
 * the stage, every word floats in callouts above the board, the detail is
 * a panel docked right. Read-only. */

export function AtlasLens(): React.JSX.Element {
  const { rows, status, refetch } = useAtlasRows(GREATER_BETA)
  const tiles = useMemo(() => buildAtlasTiles(rows, GREATER_BETA), [rows])
  const graph = useMemo(() => buildAtlasAreas(rows, tiles, GREATER_BETA), [rows, tiles])
  const byId = useMemo(() => new Map(tiles.map((tile) => [tile.id, tile])), [tiles])
  const areaOfTile = useMemo(() => {
    const map = new Map<string, string>()
    for (const area of graph.areas) {
      for (const tile of area.tiles) map.set(tile.id, area.name)
    }
    return map
  }, [graph])
  const rowActive = useMemo(() => {
    const now = Date.now()
    const map = new Map<string, boolean>()
    for (const row of rows) map.set(row.id, isActiveRow(row.lastEditedTime, now))
    return map
  }, [rows])

  const { hostRef, size } = useAtlasViewport()
  const {
    hoverDistrict,
    selectedId,
    activeArea,
    selected,
    chain,
    openSet,
    waitsOn,
    unblocks,
    setHoverId,
    setHoverDistrict,
    openPart,
    openArea,
    closeDetail,
    closeArea
  } = useAtlasSelection({ byId, graph, areaOfTile, status })

  /* No recent edits anywhere: roads run a slow default trickle with a
   * note, so the city never looks dead. */
  const activityKnown = rows.some(
    (row) => row.lastEditedTime !== null && row.lastEditedTime !== undefined && row.lastEditedTime !== ''
  )
  const model = useMemo(() => buildSceneModel(graph, activityKnown), [graph, activityKnown])
  const feedRef = useRef<AnchorSink | null>(null)
  if (feedRef.current === null) feedRef.current = createAnchorFeed()
  const view: SceneView = useMemo(
    () => ({
      district: activeArea,
      part: selectedId,
      chain,
      insetRight: selectedId === null ? 0 : ATLAS_PANEL_WIDTH
    }),
    [activeArea, selectedId, chain]
  )
  const { items, presence, reserved, settled } = useAtlasOverlay({
    graph,
    activeArea,
    chain,
    hoverDistrict,
    openSet,
    model,
    selectedId,
    size
  })

  if (status === 'loading') {
    return (
      <div className="moki-atlas-lens" data-testid="atlas-lens">
        <div className="moki-atlas-state">
          <QuietState icon="map" text="Loading Atlas" label="Loading Atlas" />
        </div>
      </div>
    )
  }
  if (status === 'signed_out' || status === 'auth_expired') {
    const copy =
      status === 'signed_out'
        ? { text: 'Connect Notion to show Atlas', label: 'Atlas needs Notion sign-in' }
        : { text: 'Notion sign-in expired for Atlas', label: 'Atlas Notion sign-in expired' }
    return (
      <div className="moki-atlas-lens" data-testid="atlas-lens">
        <div className="moki-atlas-state">
          <QuietState icon="map" text={copy.text} label={copy.label} />
        </div>
      </div>
    )
  }
  if (status === 'unreachable' && tiles.length === 0) {    return (
      <div className="moki-atlas-lens" data-testid="atlas-lens">
        <div className="moki-atlas-state">
          <QuietState
            icon="map"
            text="Atlas is unreachable"
            label="Atlas is unreachable"
            alert
            action={
              <QuietButton type="button" onClick={refetch}>
                Retry
              </QuietButton>
            }
          />
        </div>
      </div>
    )
  }

  if (tiles.length === 0) {
    return (
      <div className="moki-atlas-lens" data-testid="atlas-lens">
        <div className="moki-atlas-state">
          <QuietState icon="map" text="No parts in Atlas" label="Atlas has no parts" />
        </div>
      </div>
    )
  }

  const scopeTiles =
    activeArea === null
      ? tiles
      : (graph.areas.find((area) => area.name === activeArea)?.tiles ?? [])
  const decisions = scopeTiles.filter(isWaitingOnDecisions).length
  const moved = activityKnown
    ? scopeTiles.filter((tile) => rowActive.get(tile.id) === true).length
    : null
  const notStarted = scopeTiles.filter((tile) => tile.bucket === 'notStarted').length

  return (
    <div className="moki-atlas-lens" data-testid="atlas-lens">
      <div ref={hostRef} className="moki-atlas-stage-host" data-testid="atlas-stage-host">
        <AtlasStage
          model={model}
          view={view}
          feed={feedRef.current}
          onPickPart={openPart}
          onPickDistrict={openArea}
          onPickGround={() => {
            if (selectedId !== null) closeDetail()
            else closeArea()
          }}
          onHoverPart={setHoverId}
          onHoverDistrict={setHoverDistrict}
        />
        <AtlasHud
          title={GREATER_BETA.title}
          areaName={activeArea}
          onBack={closeArea}
          decisions={decisions}
          movedThisWeek={moved}
          notStarted={notStarted}
        />
        <AtlasCallouts
          items={items}
          presence={presence}
          settled={settled}
          feed={feedRef.current}
          size={size}
          reserved={reserved}
          onOpen={(item) => {
            if (item.kind === 'district') openArea(item.name)
            else openPart(item.id)
          }}
          onHover={(item) => {
            if (item === null) {
              setHoverId(null)
              setHoverDistrict(null)
            } else if (item.kind === 'district') {
              setHoverDistrict(item.name)
            } else {
              setHoverId(item.id)
            }
          }}
        />
        <AtlasKey stageWidth={size.w} />
        {selected !== null && (
          <AtlasPanel
            tile={selected}
            waitsOn={waitsOn}
            unblocks={unblocks}
            areaName={areaOfTile.get(selected.id) ?? ''}
            onClose={closeDetail}
            onOpenPart={openPart}
          />
        )}
        {status === 'unreachable' && (
          <div className="moki-atlas-notice" role="status">
            <Text variant="small">Atlas is unreachable, showing last good rows</Text>
            <QuietButton type="button" onClick={refetch}>
              Retry
            </QuietButton>
          </div>
        )}
      </div>
    </div>
  )
}

