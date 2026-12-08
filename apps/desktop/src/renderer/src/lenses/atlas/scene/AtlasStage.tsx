import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { ATLAS_FALLBACK_SIZE, type SceneModel, type SceneView, type StageSize } from './contract'
import { layoutDistricts } from './layout'
import { posePosition, restPose, settledAnchors, STAGE_FOV } from './cameraRig'
import { readPalette, type AtlasPalette } from './palette'
import { createStageRenderer, type StageRenderer } from './renderer'
import { buildCity } from './city'
import { createFlight } from './flight'
import { createPicker, type PickCallbacks } from './picking'
import { publishLiveAnchors, type AnchorSink } from './anchors'
import './AtlasStage.css'

/* The WebGL city: one canvas, a ResizeObserver, raycast picking, and a
 * render loop that dies on unmount. The scene is built by city.ts and
 * steered by flight.ts; this file owns the canvas, the loop and the
 * accessible fallback. Without WebGL the stage renders no canvas but
 * still publishes settled anchors, so labels stay usable. */

export interface AtlasStageProps {
  model: SceneModel
  view: SceneView
  feed: AnchorSink
  onPickPart: (id: string) => void
  onPickDistrict: (name: string) => void
  onPickGround: () => void
  onHoverPart: (id: string | null) => void
  onHoverDistrict: (name: string | null) => void
}

function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

interface SceneCtl {
  goal: (view: SceneView, size: StageSize) => void
  links: () => void
  size: (size: StageSize) => void
}

export function AtlasStage(props: AtlasStageProps): React.JSX.Element {
  const { model, view, feed } = props
  const hostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [size, setSize] = useState<StageSize>({ w: 0, h: 0 })
  const [noGL, setNoGL] = useState(false)
  const [glLost, setGlLost] = useState(false)
  // Refetch rows rebuild the model object constantly: only rebuild the
  // scene when the value actually changed, so camera and rise survive.
  const fingerprint = useMemo(() => JSON.stringify(model), [model])
  const stableRef = useRef<{ key: string; model: SceneModel } | null>(null)
  if (stableRef.current === null || stableRef.current.key !== fingerprint) {
    stableRef.current = { key: fingerprint, model }
  }
  const stableModel = stableRef.current.model
  const layouts = useMemo(() => layoutDistricts(stableModel), [stableModel])
  const reduced = useMemo(reducedMotion, [])
  const reducedRef = useRef(reduced)
  reducedRef.current = reduced
  const viewRef = useRef(view)
  viewRef.current = view
  const risenRef = useRef(false)
  const ctlRef = useRef<SceneCtl | null>(null)
  const pickerRef = useRef<{ setCallbacks: (c: PickCallbacks) => void } | null>(null)

  // Picker handlers stay live across lens re-renders without rebuilding.
  useEffect(() => {
    pickerRef.current?.setCallbacks({
      onPickPart: props.onPickPart,
      onPickDistrict: props.onPickDistrict,
      onPickGround: props.onPickGround,
      onHoverPart: props.onHoverPart,
      onHoverDistrict: props.onHoverDistrict
    })
  })

  // Stage size from the host box.
  useEffect(() => {
    const host = hostRef.current
    if (host === null) return
    const measure = (): void => {
      const rect = host.getBoundingClientRect()
      setSize({ w: Math.max(1, Math.round(rect.width)), h: Math.max(1, Math.round(rect.height)) })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  const sized: StageSize = useMemo(
    () => (size.w > 0 ? size : ATLAS_FALLBACK_SIZE),
    [size]
  )

  // No-WebGL — or context-lost — path: settled anchors only, so labels
  // stay usable and keep tracking the current view and size.
  useEffect(() => {
    if (!noGL && !glLost) return
    feed.publish(settledAnchors(stableModel, view, sized))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noGL, glLost, stableModel, view, size, feed])

  // Context loss tears the scene down but keeps the canvas; restore builds
  // it again. Its own effect, because losing the context cleans up the build
  // effect and a listener living there would never hear the restore.
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null || noGL) return
    const onLost = (event: Event): void => {
      event.preventDefault()
      setGlLost(true)
    }
    const onRestored = (): void => setGlLost(false)
    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)
    return () => {
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
    }
  }, [noGL])

  // Build the scene once per model; view and size steer it via ctlRef.
  // While the context is lost the build waits for restore instead of
  // throwing the canvas away for good.
  useEffect(() => {
    const host = hostRef.current
    const canvas = canvasRef.current
    if (host === null || canvas === null || noGL || glLost) return
    const palette: AtlasPalette = readPalette()
    let stage: StageRenderer
    try {
      stage = createStageRenderer(canvas, palette)
    } catch {
      setNoGL(true)
      return
    }

    const { renderer, composer, scene, camera } = stage
    camera.fov = STAGE_FOV

    const city = buildCity({
      scene,
      model: stableModel,
      layouts,
      palette,
      view: viewRef.current,
      reduced: reducedRef.current,
      allowRise: !risenRef.current && !document.hidden,
      onRiseComplete: () => {
        risenRef.current = true
      }
    })
    if (reducedRef.current || document.hidden) risenRef.current = true

    const flight = createFlight({
      canvas,
      initial: restPose(stableModel, viewRef.current, sized),
      reduced: () => reducedRef.current,
      restPoseFor: (v, s) => restPose(stableModel, v, s)
    })

    ctlRef.current = {
      goal: (v, s) => flight.setGoal(v, s),
      links: () => city.setLinks(viewRef.current),
      size: (s) => {
        if (s.w === 0 || s.h === 0) return
        renderer.setSize(s.w, s.h, false)
        composer.setSize(s.w, s.h)
        camera.aspect = s.w / s.h
        camera.updateProjectionMatrix()
        city.setPixelSize(s.w * renderer.getPixelRatio(), s.h * renderer.getPixelRatio())
      }
    }

    const picker = createPicker(canvas, camera, city.pickables, {
      onPickPart: props.onPickPart,
      onPickDistrict: props.onPickDistrict,
      onPickGround: props.onPickGround,
      onHoverPart: props.onHoverPart,
      onHoverDistrict: props.onHoverDistrict
    })
    pickerRef.current = picker

    const anchorVec = new THREE.Vector3()
    const publishLive = (): void => {
      publishLiveAnchors(
        feed,
        (x, y, z) => {
          const projected = anchorVec.set(x, y, z).project(camera)
          return { x: projected.x, y: projected.y, z: projected.z }
        },
        layouts,
        host.clientWidth || sized.w,
        host.clientHeight || sized.h
      )
    }

    ctlRef.current.size(sized)
    ctlRef.current.goal(viewRef.current, sized)
    city.setLinks(viewRef.current)

    let raf = 0
    let stopped = false
    let last = performance.now()
    const born = last
    const stop = (): void => {
      stopped = true
      cancelAnimationFrame(raf)
    }
    const frame = (now: number): void => {
      if (stopped) return
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const t = (now - born) / 1000
      const pose = flight.frame(dt, t)
      const pos = posePosition(pose)
      camera.position.set(pos.x, pos.y, pos.z)
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z)
      city.setCamXZ(camera.position.x, camera.position.z)
      city.update(dt, t, viewRef.current, reducedRef.current)
      composer.render()
      publishLive()
    }

    // First frame is immediate — hidden capture windows never run rAF.
    city.update(0, reducedRef.current ? 0 : 0.5, viewRef.current, reducedRef.current)
    poseCamera(host)
    city.setCamXZ(camera.position.x, camera.position.z)
    composer.render()
    publishLive()

    function poseCamera(hostEl: HTMLDivElement): void {
      const pose = restPose(stableModel, viewRef.current, {
        w: hostEl.clientWidth || sized.w,
        h: hostEl.clientHeight || sized.h
      })
      const pos = posePosition(pose)
      camera.position.set(pos.x, pos.y, pos.z)
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z)
    }

    const onVisibility = (): void => {
      if (document.hidden) {
        cancelAnimationFrame(raf)
      } else {
        last = performance.now()
        if (!stopped) raf = requestAnimationFrame(frame)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    if (!document.hidden) raf = requestAnimationFrame(frame)

    return () => {
      ctlRef.current = null
      if (pickerRef.current === picker) pickerRef.current = null
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
      picker.dispose()
      flight.dispose()
      city.dispose()
      stage.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stableModel, noGL, glLost])

  // View and size steer the running scene without rebuilding it.
  useEffect(() => {
    if (noGL) return
    ctlRef.current?.size(sized)
    ctlRef.current?.goal(view, sized)
    ctlRef.current?.links()
  }, [view, sized, noGL])

  // The overlay callouts are the accessible controls: without WebGL the
  // stage renders nothing but the empty host and keeps anchors published.
  if (noGL) {
    return <div ref={hostRef} className="moki-atlas-stage" data-testid="atlas-stage" />
  }

  return (
    <div ref={hostRef} className="moki-atlas-stage" data-testid="atlas-stage">
      <canvas ref={canvasRef} className="moki-atlas-canvas" aria-hidden="true" />
    </div>
  )
}
