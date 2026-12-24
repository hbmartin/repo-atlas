import type { AtlasRepo } from '../types'

export interface Connections {
  matches: Set<string>
  edges: { from: string; to: string; highlighted: boolean }[]
}

// Edges are undirected on screen, but the ranking belongs to each repository.
export function connections(repos: AtlasRepo[], visible: Set<string>, selected: AtlasRepo | null, reveal: boolean): Connections {
  const matches = new Set<string>()
  const pairs = new Map<string, Connections['edges'][number]>()
  function connect(from: string, to: string, highlighted: boolean) {
    if (from === to) return
    const key = from < to ? from + ':' + to : to + ':' + from
    pairs.set(key, { from, to, highlighted })
  }
  for (const repo of repos) {
    const best = repo.neighbors[0]?.full_name
    if (best && visible.has(repo.full_name) && visible.has(best)) connect(repo.full_name, best, false)
  }
  if (selected) {
    for (const { full_name: name } of selected.neighbors.slice(0, 5)) {
      if (!reveal && !visible.has(name)) continue
      matches.add(name)
      connect(selected.full_name, name, true)
    }
  }
  return { matches, edges: Array.from(pairs.values()) }
}

export interface ScreenPoint { x: number; y: number; radius: number; depth: number; dimmed?: boolean }

// After Free flight, Orbit should turn around what the user is looking at: the
// selection, else the nearest clear planet near the middle of the view.
export function pivotDepth(points: Map<string, ScreenPoint>, selected: string | null, width: number, height: number) {
  const chosen = selected ? points.get(selected) : undefined
  if (chosen) return chosen.depth
  let central = Infinity, any = Infinity
  for (const p of points.values()) {
    any = Math.min(any, p.depth)
    if (!p.dimmed && Math.abs(p.x - width / 2) < width / 4 && Math.abs(p.y - height / 2) < height / 4) {
      central = Math.min(central, p.depth)
    }
  }
  const depth = central < Infinity ? central : any
  return depth < Infinity ? depth : undefined
}

// The highlighted group renders over translucent planets, even when farther
// away. Outside the silhouettes, use the nearest center within tap tolerance.
export function pickPlanet(points: Map<string, ScreenPoint>, x: number, y: number, tolerance: number) {
  let closest: string | null = null
  let distance = Infinity
  for (const [name, p] of points) {
    const d = Math.hypot(p.x - x, p.y - y)
    if (d > Math.max(p.radius, tolerance)) continue
    const score = d <= p.radius ? (p.dimmed ? -1 : -2) + p.depth / (p.depth + 1) : d
    if (score < distance) {
      closest = name
      distance = score
    }
  }
  return closest
}
