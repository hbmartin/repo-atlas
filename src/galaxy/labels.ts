import type { AtlasCluster, AtlasRepo } from '../types'
import type { ScreenPoint } from './model'

type Box = { x: number; y: number; w: number; h: number }

export function createLabels(overlay: HTMLElement, repos: AtlasRepo[], clusters: AtlasCluster[],
  onRegion: (label: string, opener: HTMLButtonElement) => void) {
  const ring = document.createElement('span')
  ring.className = 'planet-ring'
  overlay.append(ring)
  const halos = Array.from({ length: 5 }, () => {
    const node = document.createElement('span')
    node.className = 'planet-halo'
    overlay.append(node)
    return node
  })
  const names = new Map(repos.map(repo => {
    const node = document.createElement('span')
    node.hidden = true
    node.textContent = repo.name
    node.className = 'planet-name'
    overlay.append(node)
    return [repo.full_name, node]
  }))
  const regions = clusters.map(cluster => {
    const node = document.createElement('button')
    node.hidden = true
    node.textContent = cluster.label
    node.onclick = () => onRegion(cluster.label, node)
    node.className = 'galaxy-region'
    overlay.append(node)
    const members = repos.filter(repo => repo.cluster_id === cluster.id).map(repo => repo.full_name)
    return { node, members, id: cluster.id }
  })
  function circle(node: HTMLElement, p: ScreenPoint | undefined, gap: number) {
    node.hidden = !p
    if (!p) return
    const r = Math.max(p.radius, 4) + gap
    node.style.width = node.style.height = 2 * r + 'px'
    node.style.transform = `translate(${p.x - r}px,${p.y - r}px)`
  }
  // Estimate widths in the overlay's monospace font without forcing a DOM
  // layout for every moving label. The selected name always has first choice.
  return function draw(points: Map<string, ScreenPoint>, width: number, height: number,
    selected: string | null, matches: Set<string>, hovered: string | null, showRegions: boolean,
    focus: number | null | undefined) {
    const occupied: Box[] = []
    for (const [name, { x, y, radius }] of points) {
      if (selected && name !== selected && !matches.has(name)) continue
      occupied.push({ x: x - radius, y: y - radius, w: 2 * radius, h: 2 * radius })
    }
    const maxWidth = Math.min(width - 12, Math.max(122, width * .38))
    function place(node: HTMLElement, x: number, y: number, force = false) {
      const w = Math.min(maxWidth, 14 + node.textContent!.length * 7)
      const h = 20
      x = Math.max(6, Math.min(width - w - 6, x - w / 2))
      y = Math.max(4, Math.min(height - h - 4, y))
      if (!force && occupied.some(b => x < b.x + b.w + 4 && x + w + 4 > b.x &&
        y < b.y + b.h + 2 && y + h + 2 > b.y)) return false
      node.style.maxWidth = maxWidth + 'px'
      node.style.transform = `translate(${Math.round(x + w / 2)}px,${Math.round(y)}px) translateX(-50%)`
      node.hidden = false
      occupied.push({ x, y, w, h })
      return true
    }
    circle(ring, selected ? points.get(selected) : undefined, 5)
    const neighbors = Array.from(matches)
    halos.forEach((halo, i) => circle(halo, points.get(neighbors[i]), 1))
    for (const node of names.values()) node.hidden = true
    const priorities = new Set([selected, hovered, ...matches])
    for (const [name, point] of points) {
      if (!selected && !point.dimmed && point.radius >= 14) priorities.add(name)
    }
    for (const name of priorities) {
      if (!name) continue
      const point = points.get(name)
      if (!point) continue
      const { x, y, radius } = point
      const node = names.get(name)!
      node.className = 'planet-name' + (name === selected ? ' selected' : name === hovered ? ' hovered' : '')
      const gap = radius + (name === selected ? 10 : 5)
      if (place(node, x, y + gap) || place(node, x, y - gap - 20)) continue
      const offset = gap + Math.min(maxWidth / 2, 7 + node.textContent!.length * 3.5)
      if (place(node, x + offset, y - 10) || place(node, x - offset, y - 10)) continue
      if (name === selected || name === hovered) place(node, x, y + gap, true)
    }
    for (const { node, members, id } of regions) {
      node.hidden = true
      if (!showRegions || (focus !== undefined && id !== focus)) continue
      const group = members.flatMap(name => points.has(name) ? [points.get(name)!] : [])
      if (!group.length) continue
      const x = group.reduce((sum, p) => sum + p.x, 0) / group.length
      const top = Math.min(...group.map(p => p.y - p.radius))
      const bottom = Math.max(...group.map(p => p.y + p.radius))
      if (bottom - top > height * .65) continue
      for (const shift of [0, -40, 40]) {
        if (top > 26 && place(node, x + shift, top - 26)) break
        if (bottom + 26 <= height && place(node, x + shift, bottom + 6)) break
      }
    }
  }
}
