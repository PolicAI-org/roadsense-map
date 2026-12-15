import * as THREE from 'three'
import type { SurroundingFeature } from '../surroundings'
import { METERS_PER_LATITUDE_DEGREE, type RouteData } from './route'

function distanceToSegmentSquared(point: THREE.Vector2, start: THREE.Vector2, end: THREE.Vector2) {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const x = point.x - start.x
  const y = point.y - start.y
  const lengthSquared = dx * dx + dy * dy
  const t = lengthSquared ? THREE.MathUtils.clamp((x * dx + y * dy) / lengthSquared, 0, 1) : 0
  return (x - t * dx) ** 2 + (y - t * dy) ** 2
}

function crossesFootprint(path: THREE.Vector2[], rings: THREE.Vector2[][], bounds: THREE.Box2, halfWidth: number) {
  const widthSquared = halfWidth ** 2
  for (let index = 1; index < path.length; index++) {
    const start = path[index - 1]
    const end = path[index]
    const minX = Math.min(start.x, end.x) - halfWidth
    const maxX = Math.max(start.x, end.x) + halfWidth
    const minY = Math.min(start.y, end.y) - halfWidth
    const maxY = Math.max(start.y, end.y) + halfWidth
    if (maxX < bounds.min.x || minX > bounds.max.x || maxY < bounds.min.y || minY > bounds.max.y) continue

    const roadX = end.x - start.x
    const roadY = end.y - start.y
    let inside = false
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j]
        const b = ring[i]
        const edgeX = b.x - a.x
        const edgeY = b.y - a.y
        if ((a.y > start.y) !== (b.y > start.y) &&
            start.x < a.x + edgeX * (start.y - a.y) / edgeY) inside = !inside

        if (maxX < Math.min(a.x, b.x) || minX > Math.max(a.x, b.x) ||
            maxY < Math.min(a.y, b.y) || minY > Math.max(a.y, b.y)) continue
        const sideA = roadX * (a.y - start.y) - roadY * (a.x - start.x)
        const sideB = roadX * (b.y - start.y) - roadY * (b.x - start.x)
        const sideStart = edgeX * (start.y - a.y) - edgeY * (start.x - a.x)
        const sideEnd = edgeX * (end.y - a.y) - edgeY * (end.x - a.x)
        if (sideA * sideB <= 0 && sideStart * sideEnd <= 0 &&
            Math.max(start.x, end.x) >= Math.min(a.x, b.x) && Math.min(start.x, end.x) <= Math.max(a.x, b.x) &&
            Math.max(start.y, end.y) >= Math.min(a.y, b.y) && Math.min(start.y, end.y) <= Math.max(a.y, b.y)) return true
        if (distanceToSegmentSquared(a, start, end) <= widthSquared ||
            distanceToSegmentSquared(b, start, end) <= widthSquared ||
            distanceToSegmentSquared(start, a, b) <= widthSquared ||
            distanceToSegmentSquared(end, a, b) <= widthSquared) return true
      }
    }
    if (inside) return true
  }
  return false
}

export function buildSurroundings(route: RouteData, features: SurroundingFeature[], roadHalfWidth: number) {
  const group = new THREE.Group()
  const bounds = new THREE.Box3().setFromPoints(route.curve.points).expandByScalar(65)
  const colors = { building: 0xb9ac9d, green: 0x65934e, water: 0x5395ae }
  const materials = new Map<SurroundingFeature['kind'], THREE.MeshLambertMaterial>()
  const roadPath = route.curve.getPoints(route.curve.arcLengthDivisions)
    .map(point => new THREE.Vector2(point.x, -point.z))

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

    const validHoles = holes.filter(ring => ring.length >= 4)
    if (kind === 'building' && crossesFootprint(roadPath, [outline, ...validHoles], area, roadHalfWidth)) continue

    const shape = new THREE.Shape(outline)
    shape.holes = validHoles.map(ring => new THREE.Path(ring))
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
