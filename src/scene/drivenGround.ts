import * as THREE from 'three'
import type { CarModel } from './models'
import { sampleMotion, type Motion } from './motion'
import { ROAD_COLORS } from './roadQuality'
import { timeAtDistance, type RouteData, type Timeline } from './route'

export const CAR_BASE_Y = 0.035
export const CAR_MAX_PITCH = 0.12
export const CAR_MAX_ROLL = 0.1
export const CAR_BOUNCE_GAIN = 0.02
export const CAR_BOUNCE_MIN = -0.045
export const CAR_BOUNCE_MAX = 0.06

const GROUND_LENGTH = 20
export const GROUND_AHEAD_LENGTH = { initial: 16, min: 0, max: 20, step: 1 } // koliko metrov naprej se prikazuje napoved reliefa
const GROUND_STEP = 0.25
const GROUND_MAX_ROWS = Math.ceil(GROUND_LENGTH / GROUND_STEP) + 2
const GROUND_AHEAD_MAX_ROWS = Math.ceil(GROUND_AHEAD_LENGTH.max / GROUND_STEP) + 3
const GROUND_TOP_COLUMNS = 5
const GROUND_COLUMNS = GROUND_TOP_COLUMNS + 2 // zgornja ploskev in dva stranska robova
const GROUND_OVERHANG = 0.25 // koliko sega podlaga čez kolesa
const GROUND_BASE_HEIGHT = 0.05
export const GROUND_HEIGHT_GAIN = { initial: 2, min: 0, max: 10, step: 0.5 } // pretiravanje višine grbin in lukenj
const GROUND_TAPER = 1.5 // na koliko metrih se podlaga na koncih spusti do ceste
const GROUND_SMOOTH_VIBRATION = 0.2 // m/s² tresljanja do katerih je podalaga zelena
const GROUND_ROUGH_VIBRATION = 0.9
const GROUND_AHEAD_OPACITY = 0.36
const GROUND_AHEAD_GRID_OPACITY = 0.2
const GROUND_GOOD_COLOR = new THREE.Color(ROAD_COLORS[1])
const GROUND_BAD_COLOR = new THREE.Color(ROAD_COLORS[3])

type GroundEdge = { x: number; z: number; deviation: number }
type GroundRow = { left: GroundEdge; right: GroundEdge; along: number; vibration: number }
export type DrivenGround = {
  leftWheel: THREE.Object3D
  rightWheel: THREE.Object3D
  restY: number
  leftLocalX: number
  rightLocalX: number
  wheelLocalY: number
  wheelLocalZ: number
  heightGain: number
  bounceBoost: number
  aheadLength: number
  rows: GroundRow[]
  lastDistance: number
  remainingAhead: number
  mesh: THREE.Mesh
  aheadMesh: THREE.Mesh
}

export function computeVehicleBounce(bounce: number, bounceBoost: number): number {
  return Math.max(CAR_BOUNCE_MIN, Math.min(bounce * CAR_BOUNCE_GAIN, CAR_BOUNCE_MAX) * bounceBoost)
}

function createRibbonGeometry(maxRows: number): THREE.BufferGeometry {
  const vertexCount = maxRows * GROUND_COLUMNS
  const geometry = new THREE.BufferGeometry()
  for (const name of ['position', 'color']) {
    geometry.setAttribute(name, new THREE.BufferAttribute(
      new Float32Array(vertexCount * 3), 3).setUsage(THREE.DynamicDrawUsage))
  }
  const indices: number[] = []
  for (let row = 0; row < maxRows - 1; row++) {
    for (let column = 0; column < GROUND_COLUMNS - 1; column++) {
      const a = row * GROUND_COLUMNS + column
      const b = a + GROUND_COLUMNS
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  geometry.setIndex(indices)
  geometry.setDrawRange(0, 0)
  return geometry
}

export function createDrivenGround({ car, wheels, frontWheels, wheelRadius }: CarModel): DrivenGround {
  const [leftWheel, rightWheel] = wheels
    .filter(wheel => !frontWheels.some(front => front.mesh === wheel))
    .sort((a, b) => b.position.x - a.position.x)

  const geometry = createRibbonGeometry(GROUND_MAX_ROWS)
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

  const aheadGeometry = createRibbonGeometry(GROUND_AHEAD_MAX_ROWS)
  const aheadMesh = new THREE.Mesh(aheadGeometry, new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.9, side: THREE.BackSide,
    transparent: true, opacity: GROUND_AHEAD_OPACITY, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }))
  const aheadGrid = new THREE.Mesh(aheadGeometry, new THREE.MeshBasicMaterial({
    color: 0x10202c, wireframe: true, transparent: true, opacity: GROUND_AHEAD_GRID_OPACITY,
    depthWrite: false,
  }))
  aheadGrid.frustumCulled = false
  aheadGrid.renderOrder = 2
  aheadMesh.add(aheadGrid)
  aheadMesh.frustumCulled = false
  aheadMesh.renderOrder = 1

  const leftLocalX = car.position.x + leftWheel.position.x
  const rightLocalX = car.position.x + rightWheel.position.x
  const wheelLocalY = car.position.y + leftWheel.position.y
  const wheelLocalZ = car.position.z + leftWheel.position.z
  const restY = CAR_BASE_Y + wheelLocalY - wheelRadius
  return {
    leftWheel, rightWheel, restY,
    leftLocalX, rightLocalX, wheelLocalY, wheelLocalZ,
    heightGain: GROUND_HEIGHT_GAIN.initial, bounceBoost: 1, aheadLength: GROUND_AHEAD_LENGTH.initial,
    rows: [], lastDistance: 0, remainingAhead: 0,
    mesh, aheadMesh,
  }
}

export function resetDrivenGround(ground: DrivenGround) {
  ground.rows.length = 0
  ground.lastDistance = 0
  ground.remainingAhead = 0
  ground.mesh.geometry.setDrawRange(0, 0)
  ground.aheadMesh.geometry.setDrawRange(0, 0)
}

const wheelHub = new THREE.Vector3()
const curvePoint = new THREE.Vector3()
const curveTangent = new THREE.Vector3()
const groundColor = new THREE.Color()

function wheelDeviation(
  wx: number, wy: number, wz: number,
  pitch: number, roll: number, bounce: number,
): number {
  const rx = -pitch
  const y1 = wx * Math.sin(roll) + wy * Math.cos(roll)
  const y2 = y1 * Math.cos(rx) - wz * Math.sin(rx)
  return bounce + y2 - wy
}

export function recordGroundRow(
  ground: DrivenGround,
  road: THREE.Object3D,
  wheelRadius: number,
  vibration: number,
  distance: number,
): boolean {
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
  ground.lastDistance = distance
  while (rows.length > GROUND_MAX_ROWS || head - rows[0].along > GROUND_LENGTH) rows.shift()
  return true
}

function writeRibbonMesh(
  mesh: THREE.Mesh,
  rows: GroundRow[],
  heightGain: number,
  rearCarry: number,
  frontCarry: number,
) {
  if (rows.length < 2) {
    mesh.geometry.setDrawRange(0, 0)
    return
  }
  const { position, color } = mesh.geometry.attributes
  const head = rows[rows.length - 1].along
  const tail = rows[0].along
  rows.forEach((row, rowIndex) => {
    const taper = THREE.MathUtils.smoothstep(
      Math.min((row.along - tail) + rearCarry, (head - row.along) + frontCarry),
      0, GROUND_TAPER,
    )
    const width = Math.hypot(row.right.x - row.left.x, row.right.z - row.left.z)
    const overhang = GROUND_OVERHANG / Math.max(width, 0.01)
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

export function rebuildGroundMesh({ rows, mesh, heightGain, remainingAhead }: DrivenGround) {
  writeRibbonMesh(mesh, rows, heightGain, 0, remainingAhead)
}

export function updateAheadGround(
  ground: DrivenGround,
  route: RouteData,
  timeline: Timeline,
  motion: Motion[],
  playIdx: number,
  travelled: number,
) {
  const { rows, leftLocalX, rightLocalX, wheelLocalY, wheelLocalZ, heightGain, bounceBoost, aheadLength } = ground
  if (aheadLength <= 0) {
    ground.remainingAhead = 0
    ground.aheadMesh.geometry.setDrawRange(0, 0)
    return
  }
  const seamDistance = rows.length > 0 ? ground.lastDistance : travelled
  const endDistance = Math.min(route.length, travelled + aheadLength)
  const remainingAhead = Math.max(0, endDistance - seamDistance)
  ground.remainingAhead = remainingAhead

  if (remainingAhead <= 0.01) {
    ground.aheadMesh.geometry.setDrawRange(0, 0)
    return
  }

  const cursor = { idx: playIdx }
  const predictedRowAt = (distance: number, along: number): GroundRow => {
    const progress = THREE.MathUtils.clamp(distance / route.length, 0, 1)
    route.curve.getPointAt(progress, curvePoint)
    route.curve.getTangentAt(progress, curveTangent)
    const len = Math.hypot(curveTangent.x, curveTangent.z) || 1
    const leftX = curveTangent.z / len
    const leftZ = -curveTangent.x / len

    const sample = motion.length > 0
      ? sampleMotion(motion, cursor, timeAtDistance(route, timeline, distance))
      : null
    const pitch = sample ? THREE.MathUtils.clamp(sample.pitch, -CAR_MAX_PITCH, CAR_MAX_PITCH) : 0
    const roll = sample ? THREE.MathUtils.clamp(sample.roll, -CAR_MAX_ROLL, CAR_MAX_ROLL) : 0
    const bounce = sample ? computeVehicleBounce(sample.smoothBounce, bounceBoost) : 0

    return {
      left: {
        x: curvePoint.x + leftX * leftLocalX,
        z: curvePoint.z + leftZ * leftLocalX,
        deviation: wheelDeviation(leftLocalX, wheelLocalY, wheelLocalZ, pitch, roll, bounce),
      },
      right: {
        x: curvePoint.x + leftX * rightLocalX,
        z: curvePoint.z + leftZ * rightLocalX,
        deviation: wheelDeviation(rightLocalX, wheelLocalY, wheelLocalZ, pitch, roll, bounce),
      },
      along,
      vibration: sample?.vibration ?? 0,
    }
  }

  const aheadRows: GroundRow[] = []
  if (rows.length > 0) {
    const seam = rows[rows.length - 1]
    aheadRows.push({ left: seam.left, right: seam.right, along: 0, vibration: seam.vibration })
  } else {
    aheadRows.push(predictedRowAt(seamDistance, 0))
  }

  const firstGrid = Math.floor(Math.max(seamDistance, travelled) / GROUND_STEP + 1) * GROUND_STEP
  for (let d = firstGrid; d < endDistance - 0.01 && aheadRows.length < GROUND_AHEAD_MAX_ROWS - 1; d += GROUND_STEP) {
    aheadRows.push(predictedRowAt(d, d - seamDistance))
  }
  aheadRows.push(predictedRowAt(endDistance, endDistance - seamDistance))

  const drivenSpan = rows.length > 1 ? rows[rows.length - 1].along - rows[0].along : 0
  writeRibbonMesh(ground.aheadMesh, aheadRows, heightGain, drivenSpan, 0)
}
