import { Color, MathUtils, Scene, Vector3, WebGLRenderer } from 'three'
import type { GalaxyRepo } from '../data'
import { regionByKey, type AtlasPresentation } from '../presentation'
import type { AtlasData, AtlasRepo, MapNavigationRequest, ViewState } from '../types'
import { GalaxyCamera, TRANSITION_MS, type Navigation } from './camera'
import { bindControls } from './controls'
import { curves, planetMesh, starfield, type Planet } from './graphics'
import { createLabels } from './labels'
import { connections, pickPlanet, pivotDepth, type Connections, type ScreenPoint } from './model'

export interface GalaxyState {
  view: ViewState
  selected: AtlasRepo | null
  visible: Set<string>
  showConnections: boolean
  highlightRegion: number | null
  highlightLanguage: string | null
  navigationRequest: MapNavigationRequest | null
}

type Actions = {
  select: (repo: AtlasRepo | null) => void
  region: (label: string, opener: HTMLButtonElement) => void
  handled: (nonce: number) => void
  ready: () => void
  fail: () => void
}

export function createGalaxy(canvas: HTMLCanvasElement, overlay: HTMLElement, data: AtlasData,
  repos: GalaxyRepo[], presentation: AtlasPresentation, actions: Actions) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  const scene = new Scene()
  const rig = new GalaxyCamera()
  const { camera } = rig
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const spheres = planetMesh(repos.length)
  const distant = planetMesh(repos.length, true)
  const background = curves(repos.length, false), foreground = curves(5, true)
  const stars = starfield()
  const objects = [stars, background.lines, foreground.lines, spheres.mesh, distant.mesh]
  scene.add(...objects)
  const labels = createLabels(overlay, repos, data.clusters, actions.region)
  const points = new Map<string, ScreenPoint>()
  const announcement = document.createElement('span')
  announcement.className = 'sr-only'
  announcement.setAttribute('aria-live', 'polite')
  overlay.append(announcement)
  const planets = new Map(repos.map(repo => {
    const base = new Color(presentation.languageColors.get(repo.primary_language_category) ?? '#9eafbf')
    return [repo.full_name, {
      repo, color: base, dimmed: false, radius: presentation.sizes.radius(repo.file_count) * .21,
      position: new Vector3(), from: new Vector3(), to: new Vector3(),
    }]
  }))
  let shown: Planet[] = []
  let dimmed: Planet[] = []
  let dirty = true
  let state: GalaxyState
  let links: Connections
  let focus: number | null | undefined
  let hovered: string | null = null
  let width = 0, height = 0
  let morphStart: number | null = null
  let request = 0, lastDraw = 0
  let ready = false, stopped = false

  function schedule() {
    if (!request && !stopped) request = requestAnimationFrame(draw)
  }
  function hover(name: string | null) {
    if (name === hovered) return
    hovered = name
    canvas.style.cursor = name ? 'pointer' : ''
    schedule()
  }
  const controls = bindControls(canvas, rig, {
    draw: schedule,
    hover: (x, y) => hover(pickPlanet(points, x, y, 8)),
    pick(x, y, touch) {
      const name = pickPlanet(points, x, y, touch ? 20 : 8)
      actions.select(name ? planets.get(name)!.repo : null)
    },
    keyboard(key) {
      if (key === 'enter' || key === ' ') {
        if (hovered && points.has(hovered)) {
          // Focus stays on the canvas, so say what the selection did.
          announcement.textContent = `${hovered} selected. Details are open.`
          actions.select(planets.get(hovered)!.repo)
        }
        return
      }
      const order = [...points.keys()]
      if (!order.length) return
      const index = order.indexOf(hovered ?? state.view.repo ?? '')
      const back = key === 'arrowleft' || key === 'arrowup'
      const next = index < 0 ? (back ? order.length - 1 : 0) : (index + (back ? -1 : 1) + order.length) % order.length
      hover(order[next])
      announcement.textContent = order[next]
    },
  })
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h || (w === width && h === height)) return false
    width = w
    height = h
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    return true
  }
  function fit(animate: boolean, overview = false) {
    const targets: Vector3[] = []
    for (const [name, { repo, to }] of planets) {
      if (!overview && state.selected) {
        if (name === state.view.repo || links.matches.has(name)) targets.push(to)
      } else if (state.visible.has(name) && (overview || focus === undefined || focus === repo.cluster_id)) {
        targets.push(to)
      }
    }
    if (!targets.length) targets.push(...[...planets.values()].map(p => p.to))
    rig.fit(targets, animate && !reduced.matches, {
      constellation: !overview && !!state.selected,
      reset: overview || (!ready && !state.selected && focus === undefined),
    })
    schedule()
  }
  const observer = new ResizeObserver(() => {
    if (!state || !resize()) return
    if (ready) rig.refit()
    else fit(false)
    schedule()
  })
  observer.observe(canvas)

  function update(next: GalaxyState) {
    const prev = state
    state = next
    const { selected, view, visible, showConnections, highlightRegion, highlightLanguage, navigationRequest } = next
    const layout = !prev || prev.view.layoutAlt !== view.layoutAlt
    const navigate = navigationRequest && navigationRequest.nonce !== prev?.navigationRequest?.nonce
    const reframe = layout || navigate || prev.selected !== selected || prev.visible !== visible ||
      prev.showConnections !== showConnections || prev.view.focusedRegion !== view.focusedRegion
    if (!reframe && prev.highlightLanguage === highlightLanguage && prev.highlightRegion === highlightRegion) return
    focus = view.focusedRegion ? regionByKey(data, view.focusedRegion)?.id ?? null : undefined
    links = connections(repos, visible, selected, showConnections)
    if (layout) morphStart = prev && !reduced.matches ? performance.now() : null
    shown = []
    dimmed = []
    dirty = true
    for (const [name, planet] of planets) {
      const { repo, from, to, position } = planet
      if (layout) {
        from.copy(position)
        to.fromArray(view.layoutAlt ? repo.xyz_alt : repo.xyz)
        if (morphStart === null) position.copy(to)
      }
      const related = selected && (name === view.repo || links.matches.has(name))
      if (!related && !visible.has(name)) continue
      const dim = selected ? !related : (highlightRegion !== null ? repo.cluster_id !== highlightRegion
        : highlightLanguage !== null ? repo.primary_language_category !== highlightLanguage
        : focus !== undefined && repo.cluster_id !== focus)
      planet.dimmed = dim
      if (dim) dimmed.push(planet)
      else shown.push(planet)
    }
    const resized = resize()
    if (reframe) {
      hover(null)
      fit(!!prev)
    } else if (resized) {
      rig.refit()
    }
    background.lines.material.opacity = selected ? .10 : .32
    if (navigate) actions.handled(navigationRequest.nonce)
    schedule()
  }

  const projected = new Vector3()
  function draw(now: number) {
    request = 0
    if (stopped || !state || !width || !height) return
    try {
      const moving = controls.step(MathUtils.clamp((now - lastDraw) / 1000, 0, .05))
      lastDraw = now
      const flying = rig.step(reduced.matches ? Infinity : now)
      if (morphStart !== null) {
        const t = reduced.matches ? 1 : MathUtils.smootherstep(now - morphStart, 0, TRANSITION_MS)
        for (const p of planets.values()) p.position.lerpVectors(p.from, p.to, t)
        dirty = true
        if (t === 1) morphStart = null
      }
      if (dirty) {
        spheres.update(shown)
        distant.update(dimmed)
        background.update(links.edges, planets)
        foreground.update(links.edges, planets)
        dirty = false
      }
      stars.position.copy(camera.position)
      renderer.render(scene, camera)
      if (stopped) return
      points.clear()
      const scale = height / (2 * Math.tan(MathUtils.degToRad(camera.fov / 2)))
      for (const [name, planet] of planets) {
        if (!state.visible.has(name) && state.view.repo !== name && !links.matches.has(name)) continue
        projected.copy(planet.position).applyMatrix4(camera.matrixWorldInverse)
        const depth = -projected.z
        if (depth < camera.near || depth > camera.far) continue
        const radius = planet.radius * scale / depth
        projected.applyMatrix4(camera.projectionMatrix)
        const x = (1 + projected.x) * width / 2, y = (1 - projected.y) * height / 2
        if (x < -radius || x > width + radius || y < -radius || y > height + radius) continue
        points.set(name, { x, y, radius, depth, dimmed: planet.dimmed })
      }
      labels(points, width, height, state.view.repo, links.matches, hovered,
        !state.selected && !state.view.layoutAlt, focus)
      if (!ready) {
        ready = true
        actions.ready()
      }
      if (flying || moving || morphStart !== null) schedule()
    } catch {
      fail()
    }
  }
  function fail() {
    if (stopped) return
    stopped = true
    actions.fail()
  }
  canvas.addEventListener('webglcontextlost', fail)
  renderer.debug.onShaderError = fail
  return {
    update,
    setMode(mode: Navigation) {
      if (mode === 'orbit' && rig.mode === 'flight') {
        const depth = pivotDepth(points, state.view.repo, width, height)
        if (depth !== undefined) rig.anchor(depth)
      }
      rig.mode = mode
    },
    zoom(delta: number) { rig.zoom(delta); schedule() },
    reset() { fit(true, true) },
    dispose() {
      stopped = true
      cancelAnimationFrame(request)
      observer.disconnect()
      controls.dispose()
      canvas.removeEventListener('webglcontextlost', fail)
      overlay.replaceChildren()
      for (const object of objects) {
        object.geometry.dispose()
        object.material.dispose()
      }
      spheres.mesh.dispose()
      distant.mesh.dispose()
      renderer.dispose()
    },
  }
}
