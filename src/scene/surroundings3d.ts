import * as THREE from 'three'
import type { SurroundingFeature } from '../surroundings'
import { METERS_PER_LATITUDE_DEGREE, type RouteData } from './route'

export function buildSurroundings(route: RouteData, features: SurroundingFeature[]) {
  const group = new THREE.Group()
  const bounds = new THREE.Box3().setFromPoints(route.curve.points).expandByScalar(65)
  const colors = { building: 0xb9ac9d, green: 0x65934e, water: 0x5395ae }
  const materials = new Map<SurroundingFeature['kind'], THREE.MeshLambertMaterial>()

  for (const { kind, coordinates, height } of features) {
    const rings = coordinates.map(ring => ring.map(([lon, lat]) => new THREE.Vector2(
      -(lon - route.origin.lon) * route.metersPerLongitudeDegree,
      (route.origin.lat - lat) * METERS_PER_LATITUDE_DEGREE,
    )))
    const [outline, ...holes] = rings
    if (!outline || outline.length < 4 || !rings.every(ring => ring.every(point =>
      Number.isFinite(point.x) && Number.isFinite(point.y),
    ))) continue
    const area = new THREE.Box2().setFromPoints(outline)
    if (area.max.x < bounds.min.x || area.min.x > bounds.max.x ||
        -area.min.y < bounds.min.z || -area.max.y > bounds.max.z) continue

    const shape = new THREE.Shape(outline)
    shape.holes = holes.filter(ring => ring.length >= 4).map(ring => new THREE.Path(ring))
    const geometry = kind === 'building'
      ? new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false })
      : new THREE.ShapeGeometry(shape)
    let material = materials.get(kind)
    if (!material) {
      material = new THREE.MeshLambertMaterial({ color: colors[kind] })
      materials.set(kind, material)
    }
    const mesh = new THREE.Mesh(geometry, material)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = kind === 'building' ? -0.28 : kind === 'water' ? -0.25 : -0.27
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}
