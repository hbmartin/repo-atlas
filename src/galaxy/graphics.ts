import {
  BufferAttribute, BufferGeometry, Color, InstancedMesh,
  Matrix4, Points, PointsMaterial, ShaderMaterial, SphereGeometry, Vector3,
} from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import type { Connections } from './model'

export type Planet = { position: Vector3; radius: number; color: Color }

// All instances use uniform scale. Light in view space keeps the terminator
// and the rim legible as the observer moves around a planet.
export function planetMesh(count: number, dim = false) {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: !dim,
    uniforms: { opacity: { value: dim ? .21 : 1 } },
    vertexShader: `
      varying vec3 base, surface, eye;
      void main() {
        vec4 p = modelViewMatrix * instanceMatrix * vec4(position, 1.);
        base = instanceColor;
        surface = normalMatrix * normal;
        eye = -p.xyz;
        gl_Position = projectionMatrix * p;
      }
    `,
    fragmentShader: `
      uniform float opacity;
      varying vec3 base, surface, eye;
      void main() {
        vec3 n = normalize(surface);
        vec3 v = normalize(eye);
        vec3 l = normalize(vec3(-.52, .64, .54));
        float diffuse = smoothstep(-.45, .92, dot(n,l));
        float glint = pow(max(dot(n,normalize(l+v)), 0.), 18.);
        float rim = pow(1. - clamp(dot(n,v), 0., 1.), 2.6);
        float light = min(1., 4. * length(base));
        vec3 atmosphere = base * .85 + vec3(.24,.45,.64) * light;
        vec3 rgb = base * (.055 + 1.22 * diffuse) + .33 * glint * light + atmosphere * rim;
        gl_FragColor = vec4(rgb, opacity);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new InstancedMesh(new SphereGeometry(1, 36, 24), material, count)
  mesh.renderOrder = dim ? -1 : 0
  mesh.frustumCulled = false
  const matrix = new Matrix4()
  return {
    mesh,
    update(planets: Planet[]) {
      mesh.visible = planets.length > 0
      mesh.count = planets.length
      planets.forEach(({ position, radius, color }, i) => {
        mesh.setMatrixAt(i, matrix.makeScale(radius, radius, radius).setPosition(position))
        mesh.setColorAt(i, color)
      })
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    },
  }
}

// Fixed buffers keep layout animation independent of edge count and avoid
// allocating a geometry or issuing a draw call for each separate arc.
export function curves(capacity: number, bright: boolean) {
  const steps = 24
  const buffer = new Float32Array(capacity * steps * 6)
  const positions = new BufferAttribute(buffer, 3)
  const geometry = new LineSegmentsGeometry().setPositions(buffer)
  const material = new LineMaterial({
    color: bright ? 0x80dcff : 0x69bce9, transparent: true, opacity: bright ? .95 : .3,
    depthWrite: false, linewidth: bright ? 1.6 : .9,
  })
  const lines = new LineSegments2(geometry, material)
  lines.renderOrder = bright ? 2 : 1
  lines.frustumCulled = false
  const p = new Vector3()
  const bend = new Vector3()
  return {
    lines,
    update(edges: Connections['edges'], planets: Map<string, Planet>) {
      let index = 0
      for (const edge of edges) {
        if (edge.highlighted !== bright) continue
        const a = planets.get(edge.from)!.position
        const b = planets.get(edge.to)!.position
        bend.subVectors(b, a)
        bend.set(-bend.y, bend.x + bend.z * .5, bend.z * .3).multiplyScalar(.14)
        for (let k = 0; k <= steps; k++) {
          const t = k / steps
          p.lerpVectors(a, b, t).addScaledVector(bend, 4 * t * (1 - t))
          if (k > 0) positions.setXYZ(index++, p.x, p.y, p.z)
          if (k < steps) positions.setXYZ(index++, p.x, p.y, p.z)
        }
      }
      geometry.instanceCount = index / 2
      geometry.attributes.instanceStart.needsUpdate = true
    },
  }
}

export function starfield() {
  const positions: number[] = []
  const colors: number[] = []
  let seed = 1827
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (let i = 0; i < 16000; i++) {
    const z = random() * 2 - 1
    const angle = random() * Math.PI * 2
    const r = Math.sqrt(1 - z * z)
    positions.push(1100 * Math.cos(angle) * r, 1100 * Math.sin(angle) * r, 1100 * z)
    const intensity = .045 + random() ** 6
    colors.push(.64 * intensity, .83 * intensity, intensity)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  const stars = new Points(geometry, new PointsMaterial({
    size: 1.25, vertexColors: true, sizeAttenuation: false, transparent: true, opacity: .6, depthWrite: false,
  }))
  stars.renderOrder = -2
  return stars
}
