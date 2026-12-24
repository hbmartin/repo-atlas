// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { GalaxyCamera } from './camera'
import { bindControls } from './controls'

function setup() {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  canvas.setPointerCapture = vi.fn()
  Object.defineProperty(canvas, 'clientHeight', { value: 400 })
  const rig = new GalaxyCamera()
  const pick = vi.fn()
  const controls = bindControls(canvas, rig, { draw: vi.fn(), pick, hover: vi.fn(), keyboard: vi.fn() })
  const pointer = (type: string, pointerId: number, clientX: number, clientY: number) => {
    canvas.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId, clientX, clientY }))
  }
  return { canvas, rig, pick, controls, pointer }
}
afterEach(() => document.body.replaceChildren())

it.each(['orbit', 'flight'] as const)('distinguishes taps, drags and two-finger gestures in %s', mode => {
  const { rig, pick, controls, pointer } = setup()
  rig.mode = mode
  const original = rig.camera.quaternion.clone()
  pointer('pointerdown', 1, 10, 10)
  pointer('pointermove', 1, 30, 10)
  expect(original.equals(rig.camera.quaternion)).toBe(false)
  pointer('pointerdown', 2, 130, 10)
  const position = rig.camera.position.clone()
  const distance = rig.distance
  pointer('pointermove', 2, 230, 10)
  if (mode === 'orbit') expect(rig.distance).toBeCloseTo(distance / 2)
  else expect(rig.camera.position.distanceTo(position)).toBeGreaterThan(15)
  const center = rig.center.clone()
  pointer('pointermove', 1, 30, 40)
  pointer('pointermove', 2, 230, 40)
  expect(center.distanceTo(rig.center)).toBeGreaterThan(2)
  pointer('pointerup', 1, 30, 40)
  pointer('pointerup', 2, 230, 40)
  expect(pick).not.toHaveBeenCalled()
  pointer('pointerdown', 3, 115, 30)
  pointer('pointerup', 3, 115, 30)
  expect(pick).toHaveBeenCalledWith(115, 30, true)
  controls.dispose()
})

it('stops WASD on blur, modal opening and disposal', () => {
  const { canvas, controls, rig } = setup()
  rig.mode = 'flight'
  const press = () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW' }))
  press()
  expect(controls.step(.05)).toBe(true)
  canvas.dispatchEvent(new FocusEvent('blur'))
  expect(controls.step(.05)).toBe(false)
  press()
  canvas.setAttribute('inert', '')
  expect(controls.step(.05)).toBe(false)
  canvas.removeAttribute('inert')
  controls.dispose()
  press()
  expect(controls.step(.05)).toBe(false)
})

it('releases a flight key whose name changed while it was held, or that a modifier interrupted', () => {
  const { canvas, controls, rig } = setup()
  rig.mode = 'flight'
  const key = (type: string, init: KeyboardEventInit) => canvas.dispatchEvent(new KeyboardEvent(type, init))
  key('keydown', { key: 'w', code: 'KeyW' })
  key('keyup', { key: '∑', code: 'KeyW' })
  expect(controls.step(.05)).toBe(false)
  key('keydown', { key: 'w', code: 'KeyW' })
  expect(controls.step(.05)).toBe(true)
  key('keydown', { key: 'Meta', code: 'MetaLeft', metaKey: true })
  expect(controls.step(.05)).toBe(false)
  controls.dispose()
})
