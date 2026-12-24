import { Box3, Euler, MathUtils, PerspectiveCamera, Quaternion, Spherical, Vector3 } from 'three'

export const TRANSITION_MS = 760
export type Navigation = 'orbit' | 'flight'
type Target = { center: Vector3; distance: number; rotation: Quaternion }
const forward = new Vector3(0, 0, -1)
const portrait = new Quaternion().setFromEuler(new Euler(Math.PI / 12, MathUtils.degToRad(-130), 0, 'YXZ'))
const initial = new Quaternion().setFromEuler(new Euler(-Math.PI / 3, -Math.PI / 2, 0, 'YXZ'))

// Work in camera coordinates so that a long, thin constellation fits even on
// portrait screens. Reserve space around the center of each sphere for its rim.
function frame(camera: PerspectiveCamera, rotation: Quaternion, points: Vector3[], padding: number): Target {
  const inverse = rotation.clone().invert()
  const local = points.map(p => p.clone().applyQuaternion(inverse))
  const center = new Box3().setFromPoints(local).getCenter(new Vector3())
  const halfHeight = Math.tan(MathUtils.degToRad(camera.fov / 2))
  const halfWidth = halfHeight * camera.aspect
  let distance = 12
  for (const p of local) {
    p.sub(center)
    distance = Math.max(distance, p.z + Math.max(
      (Math.abs(p.x) + 2) / halfWidth, (Math.abs(p.y) + 2) / halfHeight,
    ) * padding + 2)
  }
  return { center: center.applyQuaternion(rotation), distance, rotation }
}

// Try a small set of nearby angles for the selected group only. Favor a clear
// gap between planet silhouettes and penalize unnecessary camera rotation.
function constellationFrame(camera: PerspectiveCamera, points: Vector3[]) {
  const start = new Euler().setFromQuaternion(camera.quaternion, 'YXZ')
  let best = frame(camera, camera.quaternion.clone(), points, 1.28)
  let bestScore = -Infinity
  for (const yaw of [0, -.45, .45, -.9, .9]) {
    for (const pitch of [0, -.42, .42, -.84, .84]) {
      const x = MathUtils.clamp(start.x + pitch, -1.5, 1.5)
      const rotation = new Quaternion().setFromEuler(new Euler(x, start.y + yaw, 0, 'YXZ'))
      const target = frame(camera, rotation, points, 1.28)
      const inverse = rotation.clone().invert()
      const projected = points.map(point => {
        const p = point.clone().sub(target.center).applyQuaternion(inverse)
        const scale = 1 / (target.distance - p.z)
        return { x: p.x * scale, y: p.y * scale, r: 1.9 * scale }
      })
      let gap = Infinity, spread = 0
      for (const [i, a] of projected.entries()) {
        for (const b of projected.slice(0, i)) {
          const separation = Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r
          gap = Math.min(gap, separation)
          spread += Math.min(separation, .5)
        }
      }
      const score = Math.min(gap, .12) * 3 + spread / points.length - .12 * Math.hypot(yaw, pitch)
      if (score > bestScore) { bestScore = score; best = target }
    }
  }
  return best
}

export class GalaxyCamera {
  camera = new PerspectiveCamera(46, 1, .05, 1600)
  mode: Navigation = 'orbit'
  center = new Vector3()
  distance = 160
  private flight: { start: number; from: Target; to: Target } | null = null
  private framed: { points: Vector3[]; padding: number } | null = null
  private moved = false

  constructor() {
    this.camera.rotation.order = 'YXZ'
    this.camera.quaternion.copy(initial)
    this.reposition()
  }

  private reposition() {
    this.camera.position.copy(forward).applyQuaternion(this.camera.quaternion)
      .multiplyScalar(-this.distance).add(this.center)
  }

  fit(points: Vector3[], animate: boolean, options: { constellation?: boolean; reset?: boolean } = {}) {
    const rotation = this.camera.quaternion.clone()
    const overview = this.camera.aspect < .85 ? portrait : initial
    const constellation = !!options.constellation && points.length > 1
    const to = constellation
      ? constellationFrame(this.camera, points)
      : frame(this.camera, options.reset ? overview : rotation, points, 1.12)
    this.framed = { points, padding: constellation ? 1.28 : 1.12 }
    this.moved = false
    this.flight = {
      start: performance.now(), from: { center: this.center.clone(), distance: this.distance, rotation }, to,
    }
    if (!animate) this.step(Infinity)
  }

  // After a resize, frame the same points again from the same angle. A camera
  // that the user has moved since the last fit stays where they left it.
  refit() {
    if (!this.framed || this.moved) return
    const rotation = this.flight?.to.rotation ?? this.camera.quaternion.clone()
    const to = frame(this.camera, rotation, this.framed.points, this.framed.padding)
    if (this.flight) {
      this.flight.to = to
    } else {
      this.center.copy(to.center)
      this.distance = to.distance
      this.reposition()
    }
  }

  step(now: number) {
    if (!this.flight) return false
    const { start, from, to } = this.flight
    const t = MathUtils.smootherstep(now - start, 0, TRANSITION_MS)
    this.center.lerpVectors(from.center, to.center, t)
    // Turn by yaw and pitch, not by the shortest arc, which would roll the
    // horizon part-way and leave it tilted if the user interrupts the flight.
    const a = new Euler().setFromQuaternion(from.rotation, 'YXZ')
    const b = new Euler().setFromQuaternion(to.rotation, 'YXZ')
    const turn = Math.atan2(Math.sin(b.y - a.y), Math.cos(b.y - a.y))
    this.camera.rotation.set(MathUtils.lerp(a.x, b.x, t), a.y + turn * t, 0)
    this.distance = MathUtils.lerp(from.distance, to.distance, t)
    this.reposition()
    if (t >= 1) this.flight = null
    return !!this.flight
  }

  interrupt() {
    this.flight = null
    this.moved = true
  }

  // Put the Orbit pivot at this depth along the line of sight. The camera
  // itself stays put, so changing mode does not shift the view.
  anchor(depth: number) {
    if (this.flight) return
    this.distance = MathUtils.clamp(depth, 3, 620)
    this.center.copy(forward).applyQuaternion(this.camera.quaternion)
      .multiplyScalar(this.distance).add(this.camera.position)
  }

  rotate(dx: number, dy: number) {
    this.interrupt()
    const camera = this.camera
    if (this.mode === 'flight') {
      camera.rotation.y -= dx
      camera.rotation.x = MathUtils.clamp(camera.rotation.x - dy, -1.55, 1.55)
      this.center.copy(forward).applyQuaternion(camera.quaternion).multiplyScalar(this.distance).add(camera.position)
    } else {
      const offset = new Spherical().setFromVector3(camera.position.clone().sub(this.center))
      offset.theta -= dx
      offset.phi = MathUtils.clamp(offset.phi - dy, .02, Math.PI - .02)
      camera.position.setFromSpherical(offset).add(this.center)
      camera.lookAt(this.center)
    }
  }

  move(right: number, up: number, ahead: number) {
    this.interrupt()
    const delta = new Vector3(right, up, -ahead).applyQuaternion(this.camera.quaternion)
    this.camera.position.add(delta)
    this.center.add(delta)
  }

  zoom(amount: number) {
    this.interrupt()
    if (this.mode === 'flight') {
      this.move(0, 0, -amount * 24)
    } else {
      this.distance = MathUtils.clamp(this.distance * Math.exp(amount), 3, 620)
      this.reposition()
    }
  }
}
