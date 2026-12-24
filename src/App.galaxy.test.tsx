// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PerspectiveCamera, Scene } from 'three'
import App from './App'
import { stubMedia, stubResizeObserver } from './test-dom'
import { makeAtlas, makeRepo } from './test-fixtures'

const graphics = vi.hoisted(() => ({ dispose: vi.fn(), available: true }))
vi.mock('three', async importOriginal => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    debug = {}
    dispose = graphics.dispose
    constructor() { if (!graphics.available) throw new Error('WebGL unavailable') }
    setPixelRatio() {}
    setSize() {}
    render(_scene: Scene, camera: PerspectiveCamera) { camera.updateMatrixWorld() }
  },
}))
vi.mock('./components/MapView', () => ({ MapView: () => <div>Map fixture</div> }))

const preference = 'martins-atlas:view'
const link = '?view=galaxy&repo=owner%2Fexample&lang=TypeScript&focus=region-0&layout=alt'
const button = (name: string) => screen.getByRole('button', { name })
const active = (name: string) => button(name).getAttribute('aria-pressed')
const first = makeRepo({
  xyz: [12, -2, 0], xyz_alt: [11, 7, -2], neighbors: [{ full_name: 'owner/python', similarity: .8 }],
})
const second = makeRepo({
  name: 'python', full_name: 'owner/python', primary_language: 'Python',
  xyz: [-10, 2, 0], xyz_alt: [-9, -7, 2], neighbors: [{ full_name: first.full_name, similarity: .8 }],
})

beforeEach(() => {
  graphics.available = true
  graphics.dispose.mockClear()
  localStorage.clear()
  stubMedia({ compact: false, reduced: true })
  stubResizeObserver()
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => makeAtlas([first, second]) }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

it('restores the constellation from a link and reveals hidden planets without changing the saved mode', async () => {
  localStorage.setItem(preference, 'list')
  window.history.replaceState(null, '', link)
  const { container } = render(<App />)
  const labels = () => Array.from(container.querySelectorAll('.planet-name:not([hidden])'), n => n.textContent)
  await waitFor(() => expect(labels()).toEqual(['example']))
  expect(active('Orbit')).toBe('true')
  expect(active('Galaxy')).toBe('true')
  fireEvent.click(button('Free flight'))
  fireEvent.click(button('Show connections'))
  await waitFor(() => expect(labels()).toEqual(['example', 'python']))
  expect(screen.getByText(/1 matching \/ 2 repositories/)).toBeTruthy()
  const query = new URLSearchParams(window.location.search)
  expect(Object.fromEntries(query)).toEqual(Object.fromEntries(new URLSearchParams(link)))
  fireEvent.click(button('Reset view'))
  expect(active('Free flight')).toBe('true')
  fireEvent.click(button('Clear filters'))
  expect(screen.queryByRole('button', { name: 'Hide extra connections' })).toBeNull()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(window.location.search).toBe('?view=galaxy&focus=region-0&layout=alt')
  expect(active('Galaxy')).toBe('true')
  window.history.replaceState(null, '', '/')
  fireEvent.popState(window)
  expect(active('List')).toBe('true')
  expect(graphics.dispose).toHaveBeenCalledTimes(1)
})

it('opens legacy links on Map and saves explicit choices after Galaxy renders', async () => {
  localStorage.setItem(preference, 'list')
  window.history.replaceState(null, '', '?repo=owner%2Fexample')
  render(<App />)
  await screen.findByText('Map fixture')
  expect(localStorage.getItem(preference)).toBe('list')
  fireEvent.click(button('Galaxy'))
  await waitFor(() => expect(localStorage.getItem(preference)).toBe('galaxy'))
  expect(window.location.search).toBe('?view=galaxy&repo=owner%2Fexample')
  fireEvent.click(button('Map'))
  expect(localStorage.getItem(preference)).toBe('map')
})

it.each(['legacy data', 'missing WebGL', 'context loss'])('falls back with selection intact on %s', async reason => {
  localStorage.setItem(preference, 'list')
  window.history.replaceState(null, '', link)
  if (reason === 'legacy data') {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => makeAtlas() }))
  }
  if (reason === 'missing WebGL') graphics.available = false
  render(<App />)
  if (reason === 'context loss') {
    await waitFor(() => expect(button('Orbit').hasAttribute('disabled')).toBe(false))
    fireEvent(screen.getByLabelText('3D repository galaxy'), new Event('webglcontextlost'))
  }
  await screen.findByText(/Galaxy is unavailable/)
  expect(active('Map')).toBe('true')
  expect(localStorage.getItem(preference)).toBe('list')
  const query = new URLSearchParams(link)
  query.set('view', 'map')
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual(Object.fromEntries(query))
})

it('keeps view controls usable if local storage is blocked', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
  render(<App />)
  await screen.findByText('Map fixture')
  expect(active('Map')).toBe('true')
  fireEvent.click(button('List'))
  expect(active('List')).toBe('true')
})

it('restores Orbit when history opens another Galaxy link while flying', async () => {
  localStorage.setItem(preference, 'list')
  window.history.replaceState(null, '', '?view=galaxy')
  render(<App />)
  await waitFor(() => expect(button('Free flight').hasAttribute('disabled')).toBe(false))
  fireEvent.click(button('Free flight'))
  expect(active('Free flight')).toBe('true')
  window.history.replaceState(null, '', link)
  fireEvent.popState(window)
  await waitFor(() => expect(button('Orbit').hasAttribute('disabled')).toBe(false))
  expect(active('Orbit')).toBe('true')
  expect(localStorage.getItem(preference)).toBe('list')
})

it('leaves keyboard focus on the canvas when a planet is selected there', async () => {
  window.history.replaceState(null, '', '?view=galaxy&lang=TypeScript')
  render(<App />)
  await waitFor(() => expect(button('Orbit').hasAttribute('disabled')).toBe(false))
  const canvas = screen.getByLabelText('3D repository galaxy')
  canvas.setPointerCapture = vi.fn()
  // The only visible planet is framed at the center of the 900 by 500 canvas.
  const pointer = (type: string) => act(() => {
    canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX: 450, clientY: 250 }))
  })
  pointer('pointerdown')
  pointer('pointerup')
  await screen.findByLabelText('example details')
  expect(document.activeElement).toBe(canvas)
})
