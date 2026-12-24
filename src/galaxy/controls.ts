import type { GalaxyCamera } from './camera'

type Pointer = { x: number; y: number }
// Physical keys, so that a modifier or another layout cannot change the name
// of a held key between its keydown and its keyup.
const FLIGHT_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']
type Handlers = {
  draw: () => void
  hover: (x: number, y: number) => void
  pick: (x: number, y: number, touch: boolean) => void
  keyboard: (key: string) => void
}

export function bindControls(canvas: HTMLCanvasElement, rig: GalaxyCamera, handlers: Handlers) {
  const abort = new AbortController()
  const options = { signal: abort.signal }
  const pointers = new Map<number, Pointer>()
  const keys = new Set<string>()
  let tap: Pointer | null = null
  const point = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  function pan(dx: number, dy: number) {
    const units = (rig.mode === 'flight' ? 40 : rig.distance * .85) / canvas.clientHeight
    rig.move(-dx * units, dy * units, 0)
  }
  canvas.addEventListener('contextmenu', e => e.preventDefault(), options)
  canvas.addEventListener('pointerdown', e => {
    canvas.focus({ preventScroll: true })
    canvas.setPointerCapture(e.pointerId)
    const p = point(e)
    pointers.set(e.pointerId, p)
    tap = pointers.size === 1 && e.button === 0 ? p : null
  }, options)
  canvas.addEventListener('pointermove', e => {
    const current = point(e)
    const before = pointers.get(e.pointerId)
    if (!before) {
      if (e.pointerType !== 'touch') handlers.hover(current.x, current.y)
      return
    }
    if (tap && Math.hypot(current.x - tap.x, current.y - tap.y) < 5) return
    tap = null
    pointers.set(e.pointerId, current)
    const dx = current.x - before.x, dy = current.y - before.y
    const other = Array.from(pointers.values()).find(p => p !== current)
    if (other) {
      // Each moving finger contributes half the change in the gesture midpoint.
      const distance = (p: Pointer) => Math.max(5, Math.hypot(other.x - p.x, other.y - p.y))
      rig.zoom(Math.log(distance(before) / distance(current)))
      pan(dx / 2, dy / 2)
    } else if (e.shiftKey || (e.buttons & 6)) {
      pan(dx, dy)
    } else {
      rig.rotate(dx * .006, dy * .006)
    }
    handlers.hover(-Infinity, -Infinity)
    handlers.draw()
  }, options)
  canvas.addEventListener('pointerup', e => {
    const p = point(e)
    if (pointers.delete(e.pointerId) && tap && Math.hypot(p.x - tap.x, p.y - tap.y) < 5) {
      handlers.pick(p.x, p.y, e.pointerType === 'touch')
    }
    tap = null
  }, options)
  function cancelPointer(e: PointerEvent) {
    pointers.delete(e.pointerId)
    tap = null
  }
  canvas.addEventListener('lostpointercapture', cancelPointer, options)
  canvas.addEventListener('pointercancel', cancelPointer, options)
  canvas.addEventListener('pointerleave', () => handlers.hover(-Infinity, -Infinity), options)
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    rig.zoom(Math.max(-.5, Math.min(.5, e.deltaY * (e.deltaMode ? .04 : .0016))))
    handlers.draw()
  }, { ...options, passive: false })

  canvas.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) {
      // The keyup of a key held with a modifier may never arrive.
      keys.clear()
      return
    }
    const key = e.key.toLowerCase()
    if (rig.mode === 'flight' && FLIGHT_KEYS.includes(e.code)) {
      keys.add(e.code)
    } else if (key === '+' || key === '=' || key === '-') {
      rig.zoom(key === '-' ? .23 : -.23)
    } else if (key.startsWith('arrow') || key === 'enter' || key === ' ') {
      handlers.keyboard(key)
    } else return
    e.preventDefault()
    handlers.draw()
  }, options)
  canvas.addEventListener('keyup', e => keys.delete(e.code), options)
  canvas.addEventListener('blur', () => keys.clear(), options)
  window.addEventListener('blur', () => keys.clear(), options)
  return {
    step(seconds: number) {
      if (rig.mode !== 'flight' || canvas.closest('[inert]')) keys.clear()
      if (!keys.size) return false
      const speed = seconds * 32
      const axis = (a: string, b: string) => (Number(keys.has(a)) - Number(keys.has(b))) * speed
      rig.move(axis('KeyD', 'KeyA'), axis('KeyE', 'KeyQ'), axis('KeyW', 'KeyS'))
      return true
    },
    dispose: () => abort.abort(),
  }
}
