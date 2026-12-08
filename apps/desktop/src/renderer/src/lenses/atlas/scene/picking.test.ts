import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CLICK_TRAVEL, createPicker, type PickCallbacks } from './picking'

/* Click means: the same primary-button press began on the canvas and the
 * pointer never travelled past the threshold. Drags, other buttons,
 * presses from elsewhere and cancels never click; leave/re-enter keeps
 * the drag. */

function setup() {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () =>
    ({ x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, toJSON: () => ({}) }) as DOMRect
  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 1200)
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
  mesh.position.set(0, 0, -5)
  mesh.userData = { partId: 'part-1' }
  mesh.updateMatrixWorld(true)
  const callbacks: PickCallbacks = {
    onPickPart: vi.fn(),
    onPickDistrict: vi.fn(),
    onPickGround: vi.fn(),
    onHoverPart: vi.fn(),
    onHoverDistrict: vi.fn()
  }
  const picker = createPicker(canvas, camera, [mesh], callbacks)
  return { canvas, picker, callbacks }
}

function press(canvas: HTMLCanvasElement, init: PointerEventInit & { pointerId: number }): void {
  canvas.dispatchEvent(
    new window.PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true, clientX: 50, clientY: 50, ...init })
  )
}

function move(canvas: HTMLCanvasElement, init: PointerEventInit & { pointerId: number }): void {
  canvas.dispatchEvent(
    new window.PointerEvent('pointermove', { bubbles: true, button: 0, isPrimary: true, clientX: 50, clientY: 50, ...init })
  )
}

function release(canvas: HTMLCanvasElement, init: PointerEventInit & { pointerId: number }): void {
  canvas.dispatchEvent(
    new window.PointerEvent('pointerup', { bubbles: true, button: 0, isPrimary: true, clientX: 50, clientY: 50, ...init })
  )
}

describe('createPicker', () => {
  it('clicks the part on press and release without travel', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      press(canvas, { pointerId: 1 })
      release(canvas, { pointerId: 1 })
      expect(callbacks.onPickPart).toHaveBeenCalledWith('part-1')
      expect(callbacks.onPickGround).not.toHaveBeenCalled()
    } finally {
      picker.dispose()
    }
  })

  it('never clicks after a drag past the threshold', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      press(canvas, { pointerId: 1 })
      move(canvas, { pointerId: 1, clientX: 50 + CLICK_TRAVEL + 1 })
      release(canvas, { pointerId: 1, clientX: 50 + CLICK_TRAVEL + 1 })
      expect(callbacks.onPickPart).not.toHaveBeenCalled()
      expect(callbacks.onPickGround).not.toHaveBeenCalled()
    } finally {
      picker.dispose()
    }
  })

  it('still clicks within the threshold', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      press(canvas, { pointerId: 1 })
      move(canvas, { pointerId: 1, clientX: 50 + CLICK_TRAVEL - 1 })
      release(canvas, { pointerId: 1, clientX: 50 + CLICK_TRAVEL - 1 })
      expect(callbacks.onPickPart).toHaveBeenCalledWith('part-1')
    } finally {
      picker.dispose()
    }
  })

  it('ignores non-primary buttons', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      press(canvas, { pointerId: 2, button: 2 })
      release(canvas, { pointerId: 2, button: 2 })
      expect(callbacks.onPickPart).not.toHaveBeenCalled()
      expect(callbacks.onPickGround).not.toHaveBeenCalled()
    } finally {
      picker.dispose()
    }
  })

  it('ignores a release for a press that began elsewhere', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      release(canvas, { pointerId: 7 })
      expect(callbacks.onPickPart).not.toHaveBeenCalled()
      expect(callbacks.onPickGround).not.toHaveBeenCalled()
    } finally {
      picker.dispose()
    }
  })

  it('remembers a drag across leave and re-enter', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      press(canvas, { pointerId: 1 })
      move(canvas, { pointerId: 1, clientX: 50 + CLICK_TRAVEL + 1 })
      canvas.dispatchEvent(new window.PointerEvent('pointerleave', { bubbles: true, pointerId: 1, isPrimary: true }))
      release(canvas, { pointerId: 1, clientX: 50 + CLICK_TRAVEL + 1 })
      expect(callbacks.onPickPart).not.toHaveBeenCalled()
      expect(callbacks.onPickGround).not.toHaveBeenCalled()
    } finally {
      picker.dispose()
    }
  })

  it('still clicks after a clean leave and re-enter', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      press(canvas, { pointerId: 1 })
      canvas.dispatchEvent(new window.PointerEvent('pointerleave', { bubbles: true, pointerId: 1, isPrimary: true }))
      release(canvas, { pointerId: 1 })
      expect(callbacks.onPickPart).toHaveBeenCalledWith('part-1')
    } finally {
      picker.dispose()
    }
  })

  it('cancels the press on pointercancel', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      press(canvas, { pointerId: 1 })
      canvas.dispatchEvent(new window.PointerEvent('pointercancel', { bubbles: true, pointerId: 1, isPrimary: true }))
      release(canvas, { pointerId: 1 })
      expect(callbacks.onPickPart).not.toHaveBeenCalled()
      expect(callbacks.onPickGround).not.toHaveBeenCalled()
    } finally {
      picker.dispose()
    }
  })

  it('ignores another pointers moves during a press', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      press(canvas, { pointerId: 1 })
      move(canvas, { pointerId: 2, clientX: 50 + CLICK_TRAVEL + 10 })
      release(canvas, { pointerId: 1 })
      expect(callbacks.onPickPart).toHaveBeenCalledWith('part-1')
    } finally {
      picker.dispose()
    }
  })

  it('drops its hover when a rebuild disposes it', () => {
    const { canvas, picker, callbacks } = setup()
    move(canvas, { pointerId: 1 })
    expect(callbacks.onHoverPart).toHaveBeenLastCalledWith('part-1')
    picker.dispose()
    expect(callbacks.onHoverPart).toHaveBeenLastCalledWith(null)
  })

  it('hovers the part and clears on leave', () => {
    const { canvas, picker, callbacks } = setup()
    try {
      move(canvas, { pointerId: 3 })
      expect(callbacks.onHoverPart).toHaveBeenCalledWith('part-1')
      move(canvas, { pointerId: 3, clientX: 5, clientY: 5 })
      expect(callbacks.onHoverPart).toHaveBeenLastCalledWith(null)
    } finally {
      picker.dispose()
    }
  })
})
