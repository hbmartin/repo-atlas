import { useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { hasGalaxyPositions } from '../data'
import type { Navigation } from '../galaxy/camera'
import type { createGalaxy, GalaxyState } from '../galaxy/scene'
import type { AtlasPresentation } from '../presentation'
import type { AtlasData, AtlasRepo } from '../types'
import './GalaxyView.css'

interface Props extends GalaxyState {
  data: AtlasData
  presentation: AtlasPresentation
  resetViewRef: Ref<HTMLButtonElement>
  onReady: () => void
  onFailure: () => void
  onNavigationHandled: (nonce: number) => void
  onSelect: (repo: AtlasRepo | null) => void
  onRegion: (label: string, clickToken?: number, opener?: HTMLElement) => void
  onCloseRegion: () => void
  onLayout: () => void
}

export function GalaxyView(props: Props) {
  const { data, presentation, onFailure, onReady } = props
  const canvas = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  const controller = useRef<ReturnType<typeof createGalaxy> | null>(null)
  const [mode, setMode] = useState<Navigation>('orbit')
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    latest.current = props
    controller.current?.update(props)
  }, [props])

  useEffect(() => {
    const { repos } = data
    if (!hasGalaxyPositions(repos)) {
      onFailure()
      return
    }
    let active = true
    import('../galaxy/scene').then(({ createGalaxy }) => {
      if (!active) return
      const scene = createGalaxy(canvas.current!, overlay.current!, data, repos, presentation, {
        select: repo => latest.current.onSelect(repo),
        region: (name, opener) => latest.current.onRegion(name, undefined, opener),
        handled: nonce => latest.current.onNavigationHandled(nonce),
        ready: () => { setReady(true); onReady() },
        fail: onFailure,
      })
      controller.current = scene
      scene.update(latest.current)
    }).catch(() => { if (active) onFailure() })
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || canvas.current?.closest('[inert]')) return
      if (event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.matches('input, textarea, select'))) return
      const current = latest.current
      if (current.selected) current.onSelect(null)
      else if (current.view.focusedRegion) current.onCloseRegion()
    }
    window.addEventListener('keydown', escape)
    return () => {
      active = false
      window.removeEventListener('keydown', escape)
      controller.current?.dispose()
      controller.current = null
    }
  }, [data, presentation, onFailure, onReady])

  function navigate(next: Navigation) {
    setMode(next)
    controller.current?.setMode(next)
    canvas.current?.focus({ preventScroll: true })
  }
  return <main className="galaxy-shell" aria-label="Galaxy">
    <div className="galaxy-tools">
      <div className="galaxy-modes" role="group" aria-label="Camera controls">
        <button disabled={!ready} aria-pressed={mode === 'orbit'} onClick={() => navigate('orbit')}>Orbit</button>
        <button disabled={!ready} aria-pressed={mode === 'flight'} onClick={() => navigate('flight')}>Free flight</button>
      </div>
      <button className="galaxy-layout" aria-pressed={props.view.layoutAlt}
        onClick={props.onLayout} aria-label="Semantic view">Semantic</button>
      <div className="galaxy-zoom">
        <button aria-label="Zoom out" onClick={() => controller.current?.zoom(.25)}>−</button>
        <button aria-label="Zoom in" onClick={() => controller.current?.zoom(-.25)}>+</button>
        <button ref={props.resetViewRef} onClick={() => controller.current?.reset()}>Reset view</button>
      </div>
    </div>
    <div className="galaxy-viewport">
      <canvas ref={canvas} tabIndex={0} data-keep-focus="" aria-label="3D repository galaxy" aria-describedby="galaxy-hint" />
      <div className="galaxy-labels" ref={overlay} />
      {!ready && <span role="status" className="galaxy-loading">Opening Galaxy…</span>}
    </div>
    <div id="galaxy-hint">
      <span className="desktop-hint">{mode === 'orbit'
        ? 'Drag to orbit  ·  Shift + drag to pan  ·  Scroll to zoom'
        : 'WASD to fly  ·  Q / E to descend or rise  ·  Drag to look'}</span>
      <span className="touch-hint">{mode === 'orbit'
        ? 'Drag to orbit · Pinch to zoom · Tap a planet'
        : 'Drag to look · Pinch to fly · Two fingers to pan'}</span>
      <span className="sr-only">Use arrow keys to browse planets and Enter to select.</span>
    </div>
  </main>
}
