import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { hasGalaxyPositions } from '../data'
import { makeRepo } from '../test-fixtures'
import { GalaxyCamera } from './camera'
import { connections, pickPlanet } from './model'

it('requires two finite position triples for every planet', () => {
  const valid = makeRepo({ xyz: [1, 2, 3], xyz_alt: [4, 5, 6] })
  expect(hasGalaxyPositions([valid])).toBe(true)
  expect(hasGalaxyPositions([valid, makeRepo()])).toBe(false)
  expect(hasGalaxyPositions([{ ...valid, xyz: [1, Infinity, 2] }])).toBe(false)
  expect(hasGalaxyPositions([{ ...valid, xyz_alt: undefined }])).toBe(false)
})

it('deduplicates mutual first choices and highlights only eligible ranked matches', () => {
  const neighbor = (name: string) => ({ full_name: name, similarity: .8 })
  const repos = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(name => makeRepo({
    full_name: name, neighbors: [neighbor(name === 'a' ? 'b' : 'a')],
  }))
  repos[0].neighbors = repos.slice(1).map(repo => neighbor(repo.full_name))
  const visible = new Set(['a', 'b', 'c', 'e', 'g'])
  const initial = connections(repos, visible, null, false)
  expect(initial.edges).toHaveLength(4)
  expect(initial.edges.every(edge => !edge.highlighted)).toBe(true)
  const selected = connections(repos, visible, repos[0], false)
  expect([...selected.matches]).toEqual(['b', 'c', 'e'])
  expect(selected.edges.filter(edge => edge.highlighted)).toHaveLength(3)
  const revealed = connections(repos, visible, repos[0], true)
  expect([...revealed.matches]).toEqual(['b', 'c', 'd', 'e', 'f'])
  expect(revealed.edges).toHaveLength(6)
  expect(visible.size).toBe(5)
  expect(connections(repos, new Set(['a']), repos[0], false).edges).toEqual([])
})

it.each([390 / 240, 320 / 540, 960 / 480])('fits a constellation at aspect ratio %f', aspect => {
  const rig = new GalaxyCamera()
  const points = [
    new Vector3(40, 20, -50), new Vector3(-40, -3, 20), new Vector3(33, 21, 20), new Vector3(30, 0, 0),
  ]
  rig.camera.aspect = aspect
  rig.camera.updateProjectionMatrix()
  rig.rotate(1.2, .7)
  rig.fit(points, false, { constellation: true })
  rig.camera.updateMatrixWorld()
  for (const p of points) {
    const { x, y, z } = p.clone().project(rig.camera)
    expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThan(.8)
    expect(Math.abs(z)).toBeLessThan(1)
  }
  rig.fit([points[0]], false, { constellation: true })
  expect(rig.center.distanceTo(points[0])).toBeLessThan(1e-8)
})

it('interrupts a flight on manual movement and distinguishes Orbit from Free flight', () => {
  const rig = new GalaxyCamera()
  rig.fit([new Vector3(1, 2, 3)], true)
  expect(rig.step(performance.now() + 300)).toBe(true)
  const target = rig.center.clone()
  rig.rotate(.5, .5)
  expect(rig.step(Infinity)).toBe(false)
  expect(rig.center.equals(target)).toBe(true)
  const position = rig.camera.position.clone()
  rig.mode = 'flight'
  rig.rotate(.3, .1)
  expect(rig.camera.position.equals(position)).toBe(true)
  rig.zoom(-.5)
  expect(position.distanceTo(rig.camera.position)).toBeCloseTo(12)
})

it('picks the nearest opaque planet and gives small planets a larger touch target', () => {
  const points = new Map([
    ['rear', { x: 50, y: 30, radius: 4, depth: 15 }],
    ['front', { x: 49, y: 30, radius: 6, depth: 10 }],
    ['dimmed', { x: 50, y: 30, radius: 6, depth: 4, dimmed: true }],
  ])
  expect(pickPlanet(points, 50, 30, 8)).toBe('front')
  expect(pickPlanet(points, 65, 30, 8)).toBeNull()
  expect(pickPlanet(points, 65, 30, 20)).toBe('rear')
})
