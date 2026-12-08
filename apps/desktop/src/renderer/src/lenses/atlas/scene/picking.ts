import * as THREE from 'three'

/* Pointer picking: raycast against building hit-masses and plinths, with
 * drag-vs-click disambiguation (a drag is never a click) and hover. A
 * release counts as a click only when the same primary-button press began
 * on this canvas and never travelled past the threshold — other buttons,
 * other pointers and presses that started elsewhere never click. The
 * press captures the pointer, so leaving and re-entering mid-drag cannot
 * forget the drag. The stage owns the listeners; this stays a small
 * pure-ish helper. */

export interface PickCallbacks {
  onPickPart: (id: string) => void
  onPickDistrict: (name: string) => void
  onPickGround: () => void
  onHoverPart: (id: string | null) => void
  onHoverDistrict: (name: string | null) => void
}

export interface Picker {
  setCallbacks: (callbacks: PickCallbacks) => void
  dispose: () => void
}

/** Pixels the pointer may travel between press and release. */
export const CLICK_TRAVEL = 5

export function createPicker(
  canvas: HTMLCanvasElement,
  camera: THREE.PerspectiveCamera,
  pickables: THREE.Object3D[],
  callbacks: PickCallbacks
): Picker {
  // Handlers arrive by ref: the scene builds once, the lens re-renders.
  const live = { current: callbacks }
  const setCallbacks = (next: PickCallbacks): void => {
    live.current = next
  }
  const raycaster = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  let down: { x: number; y: number; pointerId: number } | null = null
  let downMoved = false
  let hoverPart: string | null = null
  let hoverDistrict: string | null = null

  const capture = (pointerId: number): void => {
    try {
      canvas.setPointerCapture(pointerId)
    } catch {
      // jsdom and un-capturable pointers: moves still arrive on canvas.
    }
  }

  const release = (pointerId: number): void => {
    try {
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId)
    } catch {
      // Never captured: nothing to release.
    }
  }

  const cast = (event: PointerEvent): THREE.Intersection | null => {
    const rect = canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(pointer, camera)
    const hits = raycaster.intersectObjects(pickables, true)
    return hits.length > 0 ? hits[0] : null
  }

  const findTarget = (hit: THREE.Intersection | null): { partId?: string; district?: string } => {
    let node: THREE.Object3D | null = hit?.object ?? null
    while (node !== null) {
      const data = node.userData as { partId?: string; district?: string }
      if (data.partId !== undefined || data.district !== undefined) return data
      node = node.parent
    }
    return {}
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (down !== null) {
      // Another pointer's moves never disturb this press.
      if (event.pointerId !== down.pointerId) return
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_TRAVEL) downMoved = true
      return
    }
    const target = findTarget(cast(event))
    const part = target.partId ?? null
    const district = target.district ?? null
    if (part !== hoverPart) {
      hoverPart = part
      live.current.onHoverPart(part)
    }
    if (district !== hoverDistrict) {
      hoverDistrict = district
      live.current.onHoverDistrict(district)
    }
    canvas.style.cursor = part !== null || district !== null ? 'pointer' : ''
  };

  const onPointerDown = (event: PointerEvent): void => {
    // Primary button only; an explicit non-primary press never starts.
    if (event.isPrimary === false || event.button !== 0) return
    down = { x: event.clientX, y: event.clientY, pointerId: event.pointerId }
    downMoved = false
    capture(event.pointerId)
  };

  const onPointerUp = (event: PointerEvent): void => {
    const press = down
    down = null
    release(event.pointerId)
    // A release only clicks for the press that began here.
    if (press === null || event.pointerId !== press.pointerId) return
    if (downMoved) {
      downMoved = false
      return
    }
    const target = findTarget(cast(event))
    if (target.partId !== undefined) live.current.onPickPart(target.partId)
    else if (target.district !== undefined) live.current.onPickDistrict(target.district)
    else live.current.onPickGround()
  };

  const onPointerCancel = (event: PointerEvent): void => {
    if (down !== null && event.pointerId === down.pointerId) {
      down = null
      downMoved = false
    }
  };

  const onPointerLeave = (): void => {
    // The press (if any) survives leave/re-enter via capture; only the
    // hover highlights clear while the pointer is away.
    if (hoverPart !== null) {
      hoverPart = null
      live.current.onHoverPart(null)
    }
    if (hoverDistrict !== null) {
      hoverDistrict = null
      live.current.onHoverDistrict(null)
    }
  };

  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerCancel)
  canvas.addEventListener('pointerleave', onPointerLeave)
  return {
    setCallbacks,
    dispose: () => {
      // A rebuild replaces this picker: drop its hover, or nobody would.
      onPointerLeave()
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerCancel)
      canvas.removeEventListener('pointerleave', onPointerLeave)
    }
  }
}
