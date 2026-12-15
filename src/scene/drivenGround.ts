import * as THREE from 'three'
import type { CarModel } from './models'
import { ROAD_COLORS } from './roadQuality'

export const CAR_BASE_Y = 0.035

const GROUND_LENGTH = 20
const GROUND_STEP = 0.25
const GROUND_MAX_ROWS = Math.ceil(GROUND_LENGTH / GROUND_STEP) + 2
const GROUND_TOP_COLUMNS = 5
const GROUND_COLUMNS = GROUND_TOP_COLUMNS + 2 // zgornja ploskev in dva stranska robova
const GROUND_OVERHANG = 0.25 // koliko sega podlaga čez kolesa
const GROUND_BASE_HEIGHT = 0.05
export const GROUND_HEIGHT_GAIN = { initial: 2, min: 0, max: 10, step: 0.5 } // pretiravanje višine grbin in lukenj
const GROUND_TAPER = 1.5 // na koliko metrih se podlaga na koncih spusti do ceste
const GROUND_SMOOTH_VIBRATION = 0.2 // m/s² tresljanja do katerih je podalaga zelena
const GROUND_ROUGH_VIBRATION = 0.9
const GROUND_GOOD_COLOR = new THREE.Color(ROAD_COLORS[1])
const GROUND_BAD_COLOR = new THREE.Color(ROAD_COLORS[3])

type GroundEdge = { x: number; z: number; deviation: number }
type GroundRow = { left: GroundEdge; right: GroundEdge; along: number; vibration: number }
export type DrivenGround = {
  leftWheel: THREE.Object3D
  rightWheel: THREE.Object3D
  restY: number
  heightGain: number
  rows: GroundRow[]
  mesh: THREE.Mesh
}

export function createDrivenGround({ car, wheels, frontWheels, wheelRadius }: CarModel): DrivenGround {
  const [leftWheel, rightWheel] = wheels
    .filter(wheel => !frontWheels.some(front => front.mesh === wheel))
    .sort((a, b) => b.position.x - a.position.x)

  const vertexCount = GROUND_MAX_ROWS * GROUND_COLUMNS
  const geometry = new THREE.BufferGeometry()
  for (const name of ['position', 'color']) {
    geometry.setAttribute(name, new THREE.BufferAttribute(
      new Float32Array(vertexCount * 3), 3).setUsage(THREE.DynamicDrawUsage))
  }
  const indices: number[] = []
  for (let row = 0; row < GROUND_MAX_ROWS - 1; row++) {
    for (let column = 0; column < GROUND_COLUMNS - 1; column++) {
      const a = row * GROUND_COLUMNS + column
      const b = a + GROUND_COLUMNS
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  geometry.setIndex(indices)
  geometry.setDrawRange(0, 0)

  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.9, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }))
  const grid = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: 0x10202c, wireframe: true, transparent: true, opacity: 0.35,
  }))
  grid.frustumCulled = false
  mesh.add(grid)
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  const restY = CAR_BASE_Y + car.position.y + leftWheel.position.y - wheelRadius
  return { leftWheel, rightWheel, restY, heightGain: GROUND_HEIGHT_GAIN.initial, rows: [], mesh }
}

export function resetDrivenGround(ground: DrivenGround) {
  ground.rows.length = 0
  ground.mesh.geometry.setDrawRange(0, 0)
}

const wheelHub = new THREE.Vector3()
const groundColor = new THREE.Color()

export function recordGroundRow(ground: DrivenGround, road: THREE.Object3D, wheelRadius: number, vibration: number): boolean {
  const { rows } = ground
  const contactOf = (wheel: THREE.Object3D): GroundEdge => {
    wheel.getWorldPosition(wheelHub)
    const deviation = wheelHub.y - wheelRadius - ground.restY
    road.worldToLocal(wheelHub)
    return { x: wheelHub.x, z: wheelHub.z, deviation }
  }
  const left = contactOf(ground.leftWheel)
  const right = contactOf(ground.rightWheel)

  const last = rows[rows.length - 1] as GroundRow | undefined
  const step = last
    ? Math.hypot(left.x + right.x - last.left.x - last.right.x, left.z + right.z - last.left.z - last.right.z) / 2
    : 0
  if (last && step < GROUND_STEP) return false

  const head = last ? last.along + step : 0
  rows.push({ left, right, along: head, vibration })
  while (rows.length > GROUND_MAX_ROWS || head - rows[0].along > GROUND_LENGTH) rows.shift()
  return true
}

export function rebuildGroundMesh({ rows, mesh, heightGain }: DrivenGround) {
  const { position, color } = mesh.geometry.attributes
  const head = rows[rows.length - 1].along
  const tail = rows[0].along
  rows.forEach((row, rowIndex) => {
    const taper = THREE.MathUtils.smoothstep(Math.min(head - row.along, row.along - tail), 0, GROUND_TAPER)
    const width = Math.hypot(row.right.x - row.left.x, row.right.z - row.left.z)
    const overhang = GROUND_OVERHANG / width
    const roughness = THREE.MathUtils.clamp(
      THREE.MathUtils.inverseLerp(GROUND_SMOOTH_VIBRATION, GROUND_ROUGH_VIBRATION, row.vibration), 0, 1)
    groundColor.copy(GROUND_GOOD_COLOR).lerp(GROUND_BAD_COLOR, roughness)

    for (let column = 0; column < GROUND_COLUMNS; column++) {
      const topColumn = THREE.MathUtils.clamp(column - 1, 0, GROUND_TOP_COLUMNS - 1)
      const isSkirt = topColumn !== column - 1
      const across = THREE.MathUtils.lerp(-overhang, 1 + overhang, topColumn / (GROUND_TOP_COLUMNS - 1))
      const deviation = THREE.MathUtils.lerp(row.left.deviation, row.right.deviation, across)
      const height = Math.max(0.01, (GROUND_BASE_HEIGHT + deviation * heightGain) * taper)
      const vertex = rowIndex * GROUND_COLUMNS + column
      position.setXYZ(
        vertex,
        THREE.MathUtils.lerp(row.left.x, row.right.x, across),
        isSkirt ? 0 : height,
        THREE.MathUtils.lerp(row.left.z, row.right.z, across),
      )
      color.setXYZ(vertex, groundColor.r, groundColor.g, groundColor.b)
    }
  })
  position.needsUpdate = true
  color.needsUpdate = true
  mesh.geometry.setDrawRange(0, (rows.length - 1) * (GROUND_COLUMNS - 1) * 6)
}
