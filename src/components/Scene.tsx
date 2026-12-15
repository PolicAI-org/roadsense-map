import { useEffect, useRef, useState, type CSSProperties } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import type { PlaybackPosition } from '../playback'
import type { SurroundingFeature } from '../surroundings'

import carModelUrl from '../assets/car_stolen.obj?url'
import carBodyTextureUrl from '../assets/CompactBlue.png'
import carLightsTextureUrl from '../assets/lights.jpg'
import carWheelTextureUrl from '../assets/wheel_C_Diffuse.png'
import goodRoadModelUrl from '../assets/roads/lepa_cesta_V2_3.obj?url'
import badRoadModelUrl from '../assets/roads/slab_odsek.obj?url'
import veryBadRoadModelUrl from '../assets/roads/zelo_slab_odsek.obj?url'
import goodRoadTextureUrl from '../assets/roads/lepa_cesta.jpg'
import badRoadTextureUrl from '../assets/roads/slaba_cesta.jpg'
import veryBadRoadTextureUrl from '../assets/roads/zelo_slaba_cesta.jpg'

// ---- tipi ----
type PacketData = { t: number; sensor: 'accel' | 'gyro'; x: number; y: number; z: number }
type MotionState = {
  pitch: number
  roll: number
  bounce: number
  ry: number
  vibration: number
}
type Motion = MotionState & { t: number }
type RoadQuality = 1 | 2 | 3
type Coordinate = { lat: number; lon: number; quality: number; ts: number | null }
type RouteData = {
  curve: THREE.CatmullRomCurve3
  length: number
  qualities: RoadQuality[]
  origin: { lat: number; lon: number }
  metersPerLongitudeDegree: number
  times: number[]
  cumulativeDistance: number[]
}
type RoadTile = {
  root: THREE.Group
  variants: Record<RoadQuality, THREE.Object3D>
  quality: RoadQuality
}
type Timeline = { t0: number; duration: number }
type SpeedSample = { t: number; v: number }

// ---- konstante ----
const ROAD_QUALITIES: RoadQuality[] = [1, 2, 3]
const ROAD_LABELS: Record<RoadQuality, string> = {
  1: 'Lepa cesta',
  2: 'Slaba cesta',
  3: 'Zelo slaba cesta',
}
const ROAD_COLORS: Record<RoadQuality, string> = {
  1: '#00e676',
  2: '#ff9d24',
  3: '#ef4444',
}

// cesta
const ROAD_TILE_SPACING = 3
const ROAD_TILE_COUNT = 13
const ROAD_SPEED = 3.2
const METERS_PER_LATITUDE_DEGREE = 110_540
const METERS_PER_LONGITUDE_DEGREE_AT_EQUATOR = 111_320

// karoserija avtomobila
const CAR_BASE_Y = 0.035
const CAR_MAX_PITCH = 0.12
const CAR_MAX_ROLL = 0.1
const CAR_BOUNCE_GAIN = 0.02
const CAR_BOUNCE_MIN = -0.045
const CAR_BOUNCE_MAX = 0.06
const CAR_BOUNCE_BOOST = { initial: 1, min: 0, max: 5, step: 0.25 } // pretiravanje poskakovanja avtomobila

// krmiljenje
const STEER_CURVATURE_SPAN = 2
const STEER_MAX = THREE.MathUtils.degToRad(35)

// puščica smeri
const ARROW_HEIGHT_ABOVE_CAR = 0.35
const ARROW_LOOKAHEAD_S = 1.5
const ARROW_MAX_YAW = THREE.MathUtils.degToRad(70)

// prevožena podlaga
const GROUND_LENGTH = 15 // koliko metrov podlage za avtom
const GROUND_STEP = 0.25
const GROUND_MAX_ROWS = Math.ceil(GROUND_LENGTH / GROUND_STEP) + 2
const GROUND_TOP_COLUMNS = 5
const GROUND_COLUMNS = GROUND_TOP_COLUMNS + 2 // zgornja ploskev in dva stranska robova
const GROUND_OVERHANG = 0.25 // koliko sega podlaga čez kolesa
const GROUND_BASE_HEIGHT = 0.05 // višina ravne podlage, da so vidne tudi luknje
const GROUND_HEIGHT_GAIN = { initial: 4, min: 0, max: 10, step: 0.5 } // pretiravanje višine grbin in lukenj
const GROUND_TAPER = 1.5 // na koliko metrih se podlaga na koncih spusti do ceste
const GROUND_SMOOTH_VIBRATION = 0.2 // m/s², do sem je podlaga zelena
const GROUND_ROUGH_VIBRATION = 0.9 // m/s², od tu naprej je podlaga rdeča
const GROUND_GOOD_COLOR = new THREE.Color(ROAD_COLORS[1])
const GROUND_BAD_COLOR = new THREE.Color(ROAD_COLORS[3])

// predvajanje
const PLAYBACK_SPEED = { initial: 1, min: 0.25, max: 4, step: 0.25 }

// senzorji
const GYRO_DPS_PER_LSB = 0.0175
const GYRO_RAD_PER_LSB = GYRO_DPS_PER_LSB * Math.PI / 180
const ACCEL_MS2_PER_LSB = 0.000061 * 9.81
const TILT_DECAY_S = 1.0
const VIBRATION_DETREND_MS = 150 // manjše okno upošteva le hitrejše tresljaje
const VIBRATION_WINDOW_MS = 250 // večje okno bolj zgladi barvo

// ostalo
const Y_AXIS = new THREE.Vector3(0, 1, 0)

const OVERLAY_BOX: CSSProperties = {
  position: 'absolute', zIndex: 2, width: 200, boxSizing: 'border-box',
  display: 'grid', gap: 6,
  padding: '8px 11px', borderRadius: 8,
  color: '#f4f8fc', background: 'rgba(5, 12, 24, 0.78)',
  border: '1px solid rgba(255,255,255,0.12)',
  boxShadow: '0 4px 18px rgba(0,0,0,0.24)',
  fontSize: 12, fontWeight: 600,
}

// ---- pomožne funkcije ----
function lastIndexAtOrBefore(count: number, keyAt: (index: number) => number, value: number): number {
  let lo = -1, hi = count - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (keyAt(mid) <= value) lo = mid; else hi = mid - 1
  }
  return lo
}

function headingOf(direction: THREE.Vector3): number {
  return Math.atan2(direction.x, direction.z)
}

function byQuality<T>(make: (quality: RoadQuality) => T): Record<RoadQuality, T> {
  return { 1: make(1), 2: make(2), 3: make(3) }
}

function clampQuality(value: number): RoadQuality {
  if (value >= 3) return 3
  if (value >= 2) return 2
  return 1
}

// ---- pot in časovnica predvajanja ----
function fillTimes(raw: (number | null)[]): number[] {
  const known = raw.flatMap((t, i) => (t !== null && Number.isFinite(t) ? [{ i, t }] : []))
  if (known.length < 2) return []

  let next = 0 
  const out = raw.map((_, i) => {
    while (next < known.length && known[next].i < i) next++
    if (next === known.length) return known[known.length - 1].t
    const after = known[next]
    if (after.i === i || next === 0) return after.t
    const before = known[next - 1]
    return before.t + (after.t - before.t) * ((i - before.i) / (after.i - before.i))
  })
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1])
  return out[out.length - 1] > out[0] ? out : []
}

function buildRoute(coordinates: Coordinate[]): RouteData | null {
  const valid = coordinates.filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lon))
  if (valid.length < 2) return null

  const origin = valid[0]
  const metersPerLongitudeDegree = METERS_PER_LONGITUDE_DEGREE_AT_EQUATOR * Math.cos(origin.lat * Math.PI / 180)
  const points: THREE.Vector3[] = []
  const qualities: RoadQuality[] = []
  const rawTimes: (number | null)[] = []

  valid.forEach(point => {
    const local = new THREE.Vector3(
      -(point.lon - origin.lon) * metersPerLongitudeDegree,
      0,
      (point.lat - origin.lat) * METERS_PER_LATITUDE_DEGREE,
    )
    const previous = points[points.length - 1]
    if (previous && previous.distanceToSquared(local) < 0.25) return
    points.push(local)
    qualities.push(clampQuality(point.quality))
    rawTimes.push(point.ts)
  })
  if (points.length < 2) return null

  const smoothed = points.map((point, index) => {
    if (index === 0 || index === points.length - 1) return point.clone()
    const from = Math.max(0, index - 2)
    const to = Math.min(points.length - 1, index + 2)
    const average = new THREE.Vector3()
    for (let cursor = from; cursor <= to; cursor++) average.add(points[cursor])
    return average.multiplyScalar(1 / (to - from + 1))
  })

  const curve = new THREE.CatmullRomCurve3(smoothed, false, 'centripetal', 0.35)
  curve.arcLengthDivisions = Math.min(10_000, Math.max(400, smoothed.length * 8))
  curve.updateArcLengths()
  const length = curve.getLength()
  if (length < 1) return null

  const divisions = curve.arcLengthDivisions
  const lengths = curve.getLengths(divisions)
  const lastIndex = smoothed.length - 1
  const cumulativeDistance = smoothed.map((_, i) => {
    const position = (i / lastIndex) * divisions
    const lo = Math.floor(position)
    const hi = Math.min(lo + 1, divisions)
    return lengths[lo] + (lengths[hi] - lengths[lo]) * (position - lo)
  })

  return {
    curve, length, qualities, origin, metersPerLongitudeDegree,
    times: fillTimes(rawTimes),
    cumulativeDistance,
  }
}

function routeProgressAt(route: RouteData, time: number): number {
  const { times, cumulativeDistance, length } = route
  const last = times.length - 1
  if (time <= times[0]) return 0
  if (time >= times[last]) return 1
  const lo = lastIndexAtOrBefore(times.length, i => times[i], time)
  const hi = lo + 1
  const span = times[hi] - times[lo]
  const f = span > 0 ? (time - times[lo]) / span : 0
  return (cumulativeDistance[lo] + (cumulativeDistance[hi] - cumulativeDistance[lo]) * f) / length
}

function qualityIndexAt(route: RouteData, distance: number): number {
  const { cumulativeDistance: cum } = route
  const lo = THREE.MathUtils.clamp(lastIndexAtOrBefore(cum.length, i => cum[i], distance), 0, cum.length - 2)
  const hi = lo + 1
  return distance - cum[lo] > cum[hi] - distance ? hi : lo
}

function buildTimeline(motion: Motion[], route: RouteData | null): Timeline {
  let t0 = Infinity, t1 = -Infinity
  if (motion.length > 1) {
    t0 = motion[0].t
    t1 = motion[motion.length - 1].t
  }
  if (route && route.times.length > 1) {
    t0 = Math.min(t0, route.times[0])
    t1 = Math.max(t1, route.times[route.times.length - 1])
  }
  if (t1 > t0) return { t0, duration: t1 - t0 }
  return { t0: 0, duration: route ? (route.length / ROAD_SPEED) * 1000 : 0 }
}

function progressAtTime(route: RouteData, timeline: Timeline, time: number): number {
  if (route.times.length > 1) return routeProgressAt(route, time)
  return timeline.duration > 0 ? THREE.MathUtils.clamp((time - timeline.t0) / timeline.duration, 0, 1) : 0
}

function gpsSpeedAt(samples: SpeedSample[], time: number): number {
  const index = lastIndexAtOrBefore(samples.length, i => samples[i].t, time)
  return samples[Math.max(0, index)].v
}

function speedKmhAt(route: RouteData, timeline: Timeline, gpsSpeed: SpeedSample[], time: number): number {
  if (gpsSpeed.length > 0) return gpsSpeedAt(gpsSpeed, time) * 3.6

  const halfWindow = 500
  const ta = Math.max(timeline.t0, time - halfWindow)
  const tb = Math.min(timeline.t0 + timeline.duration, time + halfWindow)
  if (tb <= ta) return 0
  const meters = (progressAtTime(route, timeline, tb) - progressAtTime(route, timeline, ta)) * route.length
  return meters / ((tb - ta) / 1000) * 3.6
}

function routeCurvatureAt(route: RouteData, progress: number): number {
  const span = Math.min(STEER_CURVATURE_SPAN, route.length / 4) / route.length
  const progressA = Math.max(0, progress - span)
  const progressB = Math.min(1, progress + span)
  const headingChange = THREE.MathUtils.euclideanModulo(
    headingOf(route.curve.getTangentAt(progressB)) - headingOf(route.curve.getTangentAt(progressA)) + Math.PI,
    Math.PI * 2,
  ) - Math.PI
  const distance = (progressB - progressA) * route.length
  return distance > 0 ? headingChange / distance : 0
}

// ---- senzorji ----

function movingAverage(times: number[], values: number[], halfWindow: number): number[] {
  let from = 0, to = 0, sum = 0
  return times.map(time => {
    while (to < times.length && times[to] <= time + halfWindow) sum += values[to++]
    while (times[from] < time - halfWindow) sum -= values[from++]
    return sum / (to - from)
  })
}

function vibrationLevels(accel: PacketData[]): number[] {
  const times = accel.map(s => s.t)
  const vertical = accel.map(s => s.z * ACCEL_MS2_PER_LSB)
  const slow = movingAverage(times, vertical, VIBRATION_DETREND_MS)
  const energy = vertical.map((value, i) => (value - slow[i]) ** 2)
  return movingAverage(times, energy, VIBRATION_WINDOW_MS).map(value => Math.sqrt(Math.max(0, value)))
}

function toMotion(samples: PacketData[]): Motion[] {
  const mean = (sensor: 'gyro' | 'accel') => {
    const m = { x: 0, y: 0, z: 0 }
    let n = 0
    for (const s of samples) {
      if (s.sensor !== sensor) continue
      m.x += s.x; m.y += s.y; m.z += s.z; n++
    }
    if (n) { m.x /= n; m.y /= n; m.z /= n }
    return m
  }
  const gyroBias = mean('gyro')
  const accelMean = mean('accel')
  const vibrations = vibrationLevels(samples.filter(s => s.sensor === 'accel'))

  const out: Motion[] = []
  let pitch = 0, roll = 0, bounce = 0, ry = 0, vibration = 0
  let accelIndex = 0
  let lastGyroT: number | null = null

  for (const s of samples) {
    if (s.sensor === 'gyro') {
      ry = (s.z - gyroBias.z) * GYRO_DPS_PER_LSB
      if (lastGyroT !== null) {
        const dt = Math.max(0, (s.t - lastGyroT) / 1000)
        const leak = Math.exp(-dt / TILT_DECAY_S)
        pitch = pitch * leak + (s.y - gyroBias.y) * GYRO_RAD_PER_LSB * dt
        roll = roll * leak + (s.x - gyroBias.x) * GYRO_RAD_PER_LSB * dt
      }
      lastGyroT = s.t
    } else {
      bounce = (s.z - accelMean.z) * ACCEL_MS2_PER_LSB
      vibration = vibrations[accelIndex++]
    }
    out.push({ t: s.t, pitch, roll, bounce, ry, vibration })
  }
  return out
}

function sampleMotion(motion: Motion[], play: { idx: number }, time: number): MotionState {
  if (time < motion[play.idx].t) play.idx = 0
  while (play.idx < motion.length - 2 && motion[play.idx + 1].t <= time) play.idx++

  const current = motion[play.idx]
  const next = motion[Math.min(play.idx + 1, motion.length - 1)]
  const alpha = THREE.MathUtils.clamp((time - current.t) / Math.max(1, next.t - current.t), 0, 1)
  const lerp = (key: keyof MotionState) => THREE.MathUtils.lerp(current[key], next[key], alpha)
  return {
    pitch: lerp('pitch'), roll: lerp('roll'), bounce: lerp('bounce'),
    ry: lerp('ry'), vibration: lerp('vibration'),
  }
}

// ---- 3D modeli ----

function configureTexture(texture: THREE.Texture, renderer: THREE.WebGLRenderer) {
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
  renderer.initTexture(texture)
}

function replaceMaterials(model: THREE.Object3D, pick: (name: string) => THREE.Material) {
  const originals = new Set<THREE.Material>()
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material]
    materials.forEach(material => originals.add(material))
    object.material = pick(materials[0].name)
  })
  originals.forEach(material => material.dispose())
}

function forEachMesh(model: THREE.Object3D, visit: (mesh: THREE.Mesh) => void) {
  model.traverse(object => { if (object instanceof THREE.Mesh) visit(object) })
}

function prepareRoadModel(model: THREE.Group, texture: THREE.Texture, quality: RoadQuality) {
  const surface = new THREE.MeshStandardMaterial({
    map: texture,
    color: quality === 1 ? 0xffffff : quality === 2 ? 0xe7e2da : 0xd8d1c8,
    roughness: quality === 1 ? 0.82 : 0.98,
    metalness: 0,
  })
  const underside = new THREE.MeshStandardMaterial({ color: 0x26282a, roughness: 1 })
  const shoulder = new THREE.MeshStandardMaterial({ color: quality === 1 ? 0x514b3d : 0x423a31, roughness: 1 })
  replaceMaterials(model, name => (name === 'Material.001' ? surface : name === 'Material.002' ? shoulder : underside))
  forEachMesh(model, mesh => { mesh.receiveShadow = true })

  const box = new THREE.Box3().setFromObject(model)
  const center = box.getCenter(new THREE.Vector3())
  model.position.set(-center.x, -box.max.y, -center.z)
  return model
}

type CarModel = {
  car: THREE.Group
  wheels: THREE.Mesh[]
  wheelRadius: number
  rearAxleZ: number
  wheelbase: number
  frontWheels: { mesh: THREE.Mesh; x: number }[]
}

function prepareCar(
  car: THREE.Group,
  bodyTexture: THREE.Texture,
  lightsTexture: THREE.Texture,
  wheelTexture: THREE.Texture,
): CarModel {
  const body = new THREE.MeshStandardMaterial({ map: bodyTexture, roughness: 0.32, metalness: 0.2 })
  const wheel = new THREE.MeshStandardMaterial({ map: wheelTexture, roughness: 0.72, metalness: 0.08 })
  const optics = new THREE.MeshStandardMaterial({
    map: lightsTexture, roughness: 0.25, metalness: 0.15, emissive: 0xffffff, emissiveIntensity: 0.12,
  })
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x182535, roughness: 0.08, transmission: 0.35, transparent: true, opacity: 0.72,
  })
  replaceMaterials(car, name => (name === 'Body' ? body : name === 'Wheel' ? wheel : name === 'Optics' ? optics : glass))

  const wheels: THREE.Mesh[] = []
  forEachMesh(car, mesh => {
    mesh.castShadow = true
    mesh.receiveShadow = true
    if (mesh.name.startsWith('Wheel')) wheels.push(mesh)
  })

  let wheelRadius = 0
  wheels.forEach(mesh => {
    mesh.geometry.computeBoundingBox()
    const wheelBox = mesh.geometry.boundingBox as THREE.Box3
    const hub = wheelBox.getCenter(new THREE.Vector3())
    mesh.geometry.translate(-hub.x, -hub.y, -hub.z)
    mesh.position.add(hub)
    wheelRadius = Math.max(wheelRadius, (wheelBox.max.y - wheelBox.min.y) / 2)
  })

  const box = new THREE.Box3().setFromObject(car)
  const center = box.getCenter(new THREE.Vector3())
  car.position.set(-center.x, -box.min.y, -center.z)

  const hubZ = wheels.map(mesh => mesh.position.z + car.position.z)
  const rearAxleZ = Math.min(...hubZ)
  const wheelbase = Math.max(...hubZ) - rearAxleZ
  const frontWheels = wheels
    .filter((_, index) => hubZ[index] > rearAxleZ + wheelbase / 2)
    .map(mesh => {
      mesh.rotation.order = 'YXZ'
      return { mesh, x: mesh.position.x + car.position.x }
    })

  return { car, wheels, wheelRadius, rearAxleZ, wheelbase, frontWheels }
}

function createDirectionArrow(): THREE.Group {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffc83d, emissive: 0xffa000, emissiveIntensity: 0.45, roughness: 0.5,
  })
  const shaftLength = 1.2
  const headLength = 0.45
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, shaftLength, 16), material)
  shaft.rotation.x = Math.PI / 2
  shaft.position.z = -0.2
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.2, headLength, 24), material)
  head.rotation.x = Math.PI / 2
  head.position.z = shaft.position.z + shaftLength / 2 + headLength / 2
  const arrow = new THREE.Group()
  arrow.add(shaft, head)
  arrow.visible = false
  return arrow
}

function setTileQuality(tile: RoadTile, quality: RoadQuality) {
  tile.quality = quality
  ROAD_QUALITIES.forEach(q => { tile.variants[q].visible = q === quality })
}

function disposeScene(scene: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()

  forEachMesh(scene, mesh => {
    geometries.add(mesh.geometry)
    const meshMaterials: THREE.Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    meshMaterials.forEach(material => {
      materials.add(material)
      Object.values(material).forEach(value => {
        if (value instanceof THREE.Texture) textures.add(value)
      })
    })
  })

  geometries.forEach(geometry => geometry.dispose())
  materials.forEach(material => material.dispose())
  textures.forEach(texture => texture.dispose())
}

// ---- prevožena podlaga ----

type GroundEdge = { x: number; z: number; deviation: number }
type GroundRow = { left: GroundEdge; right: GroundEdge; along: number; vibration: number }
type DrivenGround = {
  leftWheel: THREE.Object3D
  rightWheel: THREE.Object3D
  restY: number
  heightGain: number
  rows: GroundRow[]
  mesh: THREE.Mesh
}

function createDrivenGround({ car, wheels, frontWheels, wheelRadius }: CarModel): DrivenGround {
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

function resetDrivenGround(ground: DrivenGround) {
  ground.rows.length = 0
  ground.mesh.geometry.setDrawRange(0, 0)
}

const wheelHub = new THREE.Vector3()
const groundColor = new THREE.Color()

function recordGroundRow(ground: DrivenGround, road: THREE.Object3D, wheelRadius: number, vibration: number): boolean {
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

function rebuildGroundMesh({ rows, mesh, heightGain }: DrivenGround) {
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

// ---- komponenta ----

function SettingSlider({ label, value, range, onChange }: {
  label: string
  value: number
  range: { min: number; max: number; step: number }
  onChange: (value: number) => void
}) {
  return (
    <label style={{ display: 'grid', gridTemplateColumns: '72px 1fr 34px', alignItems: 'center', gap: 6 }}>
      {label}
      <input
        type="range" min={range.min} max={range.max} step={range.step} value={value}
        onChange={event => onChange(Number(event.target.value))}
        style={{ width: '100%', minWidth: 0, margin: 0, cursor: 'pointer' }}
      />
      <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{value}×</span>
    </label>
  )
}

export default function Scene({ fileId, compact, onPositionChange }: {
function buildSurroundings(route: RouteData, features: SurroundingFeature[]) {
  const group = new THREE.Group()
  const bounds = new THREE.Box3().setFromPoints(route.curve.points).expandByScalar(65)
  const colors = { building: 0xb9ac9d, green: 0x65934e, water: 0x5395ae }
  const materials = new Map<SurroundingFeature['kind'], THREE.MeshLambertMaterial>()

  for (const { kind, coordinates, height } of features) {
    const rings = coordinates.map(ring => ring.map(([lon, lat]) => new THREE.Vector2(
      (lon - route.origin.lon) * route.metersPerLongitudeDegree,
      (route.origin.lat - lat) * 110_540,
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

export default function Scene({ fileId, onPositionChange, surroundings }: {
  fileId: number | null
  compact: boolean
  onPositionChange: (position: PlaybackPosition | null) => void
  surroundings: SurroundingFeature[]
}) {
  const mountRef = useRef<HTMLDivElement>(null)
  const readoutRef = useRef<HTMLDivElement>(null)
  const motionRef = useRef<Motion[]>([])
  const gpsSpeedRef = useRef<SpeedSample[]>([])
  const timelineRef = useRef<Timeline>({ t0: 0, duration: 0 })
  const routeRef = useRef<RouteData | null>(null)
  const surroundingsRef = useRef(surroundings)
  const driveReadyRef = useRef(false)
  const positionCallbackRef = useRef(onPositionChange)
  const playRef = useRef({ elapsedMs: 0, idx: 0 })
  const [heightGain, setHeightGain] = useState(GROUND_HEIGHT_GAIN.initial)
  const [bounceBoost, setBounceBoost] = useState(CAR_BOUNCE_BOOST.initial)
  const [playbackSpeed, setPlaybackSpeed] = useState(PLAYBACK_SPEED.initial)
  const settingsRef = useRef({ heightGain, bounceBoost, playbackSpeed })
  const [displayedQuality, setDisplayedQuality] = useState<RoadQuality>(1)
  const [driveReady, setDriveReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const readoutRef = useRef<HTMLDivElement>(null)
  const seekRef = useRef<HTMLInputElement>(null)
  const durationRef = useRef(0)
  const seekPendingRef = useRef(false)

  useEffect(() => {
    positionCallbackRef.current = onPositionChange
  }, [onPositionChange])

  useEffect(() => {
    settingsRef.current = { heightGain, bounceBoost, playbackSpeed }
  }, [heightGain, bounceBoost, playbackSpeed])
    surroundingsRef.current = surroundings
  }, [surroundings])

  useEffect(() => {
    let active = true
    motionRef.current = []
    gpsSpeedRef.current = []
    routeRef.current = null
    timelineRef.current = { t0: 0, duration: 0 }
    positionCallbackRef.current(null)
    setDriveReady(false)
    playRef.current = { elapsedMs: 0, idx: 0 }
    setDisplayedQuality(1)
    if (fileId == null) return () => { active = false }

    Promise.all([
      window.electronAPI.getMotion(fileId),
      window.electronAPI.getCoordinatesByFile(fileId),
      window.electronAPI.getGpsSpeed(fileId),
    ]).then(([packets, coordinates, gpsSpeed]) => {
      if (!active) return
      const route = buildRoute(coordinates)
      const motion = toMotion(packets)
      motionRef.current = motion
      gpsSpeedRef.current = gpsSpeed
      routeRef.current = route
      timelineRef.current = buildTimeline(motion, route)
      playRef.current = { elapsedMs: 0, idx: 0 }
      setDriveReady(route !== null)
    }).catch(error => {
      console.error('Drive data load failed:', error)
    })

    return () => { active = false }
  }, [fileId])

  useEffect(() => {
    const element = mountRef.current
    if (!element) return

    // ---- postavitev scene ----
    let disposed = false
    let frame = 0
    let previousFrame = performance.now()
    let lastMapUpdate = 0
    let lastMapProgress = -1
    let lastDisplayedQuality: RoadQuality = 1
    let vehicleRig: THREE.Group | null = null
    let road: THREE.Group | null = null
    let surroundingsGroup: THREE.Group | null = null
    let surroundingsRoute: RouteData | null = null
    let renderedFeatures: SurroundingFeature[] | null = null
    const roadTiles: RoadTile[] = []

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x9eb7c9)
    scene.fog = new THREE.Fog(0x9eb7c9, 14, 34)

    const camera = new THREE.PerspectiveCamera(52, element.clientWidth / element.clientHeight, 0.1, 120)
    camera.position.set(5.2, 3.1, -7.2)

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(element.clientWidth, element.clientHeight)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    element.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.06
    controls.target.set(0, 0.65, 1.1)
    controls.minDistance = 3.5
    controls.maxDistance = 16
    controls.maxPolarAngle = Math.PI * 0.48

    scene.add(new THREE.HemisphereLight(0xe9f5ff, 0x435034, 1.7))
    const sun = new THREE.DirectionalLight(0xfff5dc, 3.2)
    sun.position.set(-6, 11, -4)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.left = -10
    sun.shadow.camera.right = 10
    sun.shadow.camera.top = 12
    sun.shadow.camera.bottom = -8
    scene.add(sun)

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.MeshStandardMaterial({ color: 0x526447, roughness: 1 }),
    )
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.28
    ground.receiveShadow = true
    scene.add(ground)

    const road = new THREE.Group()
    road.visible = false
    scene.add(road)
    const roadTiles: RoadTile[] = []

    const vehicleRig = new THREE.Group()
    vehicleRig.position.y = CAR_BASE_Y
    scene.add(vehicleRig)
    const directionArrow = createDirectionArrow()
    vehicleRig.add(directionArrow)

    let carModel: CarModel | null = null
    let drivenGround: DrivenGround | null = null

    // ---- stanje med sličicami ----
    let disposed = false
    let frame = 0
    let previousFrame = performance.now()
    let lastMapUpdate = 0
    let lastMapProgress = -1
    let lastDisplayedQuality: RoadQuality = 1
    let smoothedSpeed = 0
    let wheelAngle = 0
    let steerCurvature = 0
    let drivenGroundPlay = playRef.current

    const loadScene = async () => {
      try {
        const textureLoader = new THREE.TextureLoader()
        const objectLoader = new OBJLoader()
        const [
          car, goodRoad, badRoad, veryBadRoad,
          bodyTexture, lightsTexture, wheelTexture, goodTexture, badTexture, veryBadTexture,
        ] = await Promise.all([
          objectLoader.loadAsync(carModelUrl),
          objectLoader.loadAsync(goodRoadModelUrl),
          objectLoader.loadAsync(badRoadModelUrl),
          objectLoader.loadAsync(veryBadRoadModelUrl),
          textureLoader.loadAsync(carBodyTextureUrl),
          textureLoader.loadAsync(carLightsTextureUrl),
          textureLoader.loadAsync(carWheelTextureUrl),
          textureLoader.loadAsync(goodRoadTextureUrl),
          textureLoader.loadAsync(badRoadTextureUrl),
          textureLoader.loadAsync(veryBadRoadTextureUrl),
        ])

        if (disposed) return
        ;[bodyTexture, lightsTexture, wheelTexture, goodTexture, badTexture, veryBadTexture]
          .forEach(texture => configureTexture(texture, renderer))

        const roadModels = { 1: goodRoad, 2: badRoad, 3: veryBadRoad }
        const roadTextures = { 1: goodTexture, 2: badTexture, 3: veryBadTexture }
        const templates = byQuality(quality => prepareRoadModel(roadModels[quality], roadTextures[quality], quality))
        for (let index = 0; index < ROAD_TILE_COUNT; index++) {
          const root = new THREE.Group()
          const variants = byQuality(quality => templates[quality].clone(true))
          ROAD_QUALITIES.forEach(quality => root.add(variants[quality]))
          const tile: RoadTile = { root, variants, quality: 1 }
          setTileQuality(tile, 1)
          road.add(root)
          roadTiles.push(tile)
        }

        carModel = prepareCar(car, bodyTexture, lightsTexture, wheelTexture)
        const carTop = new THREE.Box3().setFromObject(carModel.car).max.y
        directionArrow.position.set(0, carTop + ARROW_HEIGHT_ABOVE_CAR, 0)
        vehicleRig.add(carModel.car)

        drivenGround = createDrivenGround(carModel)
        road.add(drivenGround.mesh)

        roadTiles.forEach(tile => ROAD_QUALITIES.forEach(quality => { tile.variants[quality].visible = true }))
        renderer.compile(scene, camera)
        roadTiles.forEach(tile => setTileQuality(tile, tile.quality))
        setLoading(false)
      } catch (error) {
        console.error('3D scene load failed:', error)
        if (!disposed) {
          setLoading(false)
          setLoadError('Modelov ceste ni bilo mogoče naložiti.')
        }
      }
    }
    void loadScene()

    // ---- koraki vsake sličice ----

    function placeRoad(route: RouteData, progress: number, now: number) {
      const point = route.curve.getPointAt(progress)
      const heading = headingOf(route.curve.getTangentAt(progress))
      road.rotation.y = -heading
      road.position.copy(point).applyAxisAngle(Y_AXIS, -heading).negate()
      road.position.z += carModel?.rearAxleZ ?? 0

      if (now - lastMapUpdate >= 100 && Math.abs(progress - lastMapProgress) > 0.000001) {
        positionCallbackRef.current({
          lat: route.origin.lat + point.z / METERS_PER_LATITUDE_DEGREE,
          lon: route.origin.lon - point.x / route.metersPerLongitudeDegree,
          bearing: (360 - THREE.MathUtils.radToDeg(heading)) % 360,
        })
        lastMapUpdate = now
        lastMapProgress = progress
      }
    }

    function updateRoadTiles(route: RouteData, distance: number) {
      const half = Math.floor(ROAD_TILE_COUNT / 2)
      roadTiles.forEach((tile, index) => {
        const tileDistance = distance + (index - half) * ROAD_TILE_SPACING
        tile.root.visible = tileDistance >= 0 && tileDistance <= route.length
        if (!tile.root.visible) return

        const tileProgress = THREE.MathUtils.clamp(tileDistance / route.length, 0, 1)
        tile.root.position.copy(route.curve.getPointAt(tileProgress))
        tile.root.rotation.y = headingOf(route.curve.getTangentAt(tileProgress))

        const quality = route.qualities[qualityIndexAt(route, tileDistance)] ?? 1
        if (quality !== tile.quality) setTileQuality(tile, quality)
      })
    }

    function updateVehicleBody(motion: MotionState | null, deltaSeconds: number) {
      const targetPitch = motion ? THREE.MathUtils.clamp(motion.pitch, -CAR_MAX_PITCH, CAR_MAX_PITCH) : 0
      const targetRoll = motion ? THREE.MathUtils.clamp(motion.roll, -CAR_MAX_ROLL, CAR_MAX_ROLL) : 0
      const targetBounce = motion
        ? Math.max(CAR_BOUNCE_MIN, Math.min(motion.bounce * CAR_BOUNCE_GAIN, CAR_BOUNCE_MAX) * settingsRef.current.bounceBoost)
        : 0
      vehicleRig.rotation.x = THREE.MathUtils.damp(vehicleRig.rotation.x, -targetPitch, 8, deltaSeconds)
      vehicleRig.rotation.z = THREE.MathUtils.damp(vehicleRig.rotation.z, targetRoll, 8, deltaSeconds)
      vehicleRig.position.y = THREE.MathUtils.damp(vehicleRig.position.y, CAR_BASE_Y + targetBounce, 8, deltaSeconds)
    }

    function updateWheels(car: CarModel, ready: boolean, deltaSeconds: number) {
      wheelAngle = (wheelAngle - (smoothedSpeed / 3.6) / car.wheelRadius * deltaSeconds) % (Math.PI * 2)
      car.wheels.forEach(wheel => { wheel.rotation.x = wheelAngle })

      const k = ready ? steerCurvature : 0
      car.frontWheels.forEach(({ mesh, x }) => {
        const angle = Math.atan2(car.wheelbase * k, 1 - x * k)
        mesh.rotation.y = THREE.MathUtils.clamp(angle, -STEER_MAX, STEER_MAX)
      })
    }

    function updateGround(ground: DrivenGround, car: CarModel, ready: boolean, vibration: number) {
      if (playRef.current !== drivenGroundPlay || !ready) {
        drivenGroundPlay = playRef.current
        resetDrivenGround(ground)
      }
      if (!ready) return
      road.updateMatrixWorld()
      vehicleRig.updateMatrixWorld()
      const { heightGain } = settingsRef.current
      const gainChanged = ground.heightGain !== heightGain
      ground.heightGain = heightGain
      if (recordGroundRow(ground, road, car.wheelRadius, vibration) || gainChanged) rebuildGroundMesh(ground)
    }

    function updateDirectionArrow(motion: MotionState | null, deltaSeconds: number) {
      directionArrow.visible = carModel !== null && motion !== null
      const targetYaw = motion
        ? THREE.MathUtils.clamp(THREE.MathUtils.degToRad(motion.ry) * ARROW_LOOKAHEAD_S, -ARROW_MAX_YAW, ARROW_MAX_YAW)
        : 0
      directionArrow.rotation.y = THREE.MathUtils.damp(directionArrow.rotation.y, targetYaw, 6, deltaSeconds)
    }

    const animate = () => {
      frame = requestAnimationFrame(animate)
      const now = performance.now()
      const frameMs = now - previousFrame
      previousFrame = now
      const { playbackSpeed } = settingsRef.current
      const deltaSeconds = Math.min(frameMs / 1000, 0.05) * playbackSpeed

      const route = routeRef.current
      const ready = route !== null
      const motion = motionRef.current
      const timeline = timelineRef.current

      const play = playRef.current
      play.elapsedMs = Math.min(play.elapsedMs + frameMs * playbackSpeed, timeline.duration)
      const playbackTime = timeline.t0 + play.elapsedMs
      const motionSample = ready && motion.length > 1 ? sampleMotion(motion, play, playbackTime) : null

      road.visible = ready
      if (route) {
        const progress = progressAtTime(route, timeline, playbackTime)
        const travelled = progress * route.length
        smoothedSpeed = THREE.MathUtils.damp(
          smoothedSpeed, speedKmhAt(route, timeline, gpsSpeedRef.current, playbackTime), 6, deltaSeconds)
        steerCurvature = THREE.MathUtils.damp(steerCurvature, routeCurvatureAt(route, progress), 4, deltaSeconds)

        const quality = route.qualities[qualityIndexAt(route, travelled)] ?? 1
        if (quality !== lastDisplayedQuality) {
          lastDisplayedQuality = quality
          setDisplayedQuality(quality)
      if (road && (route !== surroundingsRoute || surroundingsRef.current !== renderedFeatures)) {
        if (surroundingsGroup) {
          road.remove(surroundingsGroup)
          disposeScene(surroundingsGroup)
        }
        surroundingsRoute = route
        renderedFeatures = surroundingsRef.current
        surroundingsGroup = route ? buildSurroundings(route, renderedFeatures) : null
        if (surroundingsGroup) road.add(surroundingsGroup)
      }
      const qualities = qualitiesRef.current
      const motionSpan = motion.length > 1 ? motion[motion.length - 1].t - motion[0].t : 0
      const fallbackDuration = route ? (route.length / ROAD_SPEED) * 1000 : 0
      const driveDuration = motionSpan > 0 ? motionSpan : fallbackDuration
      durationRef.current = driveDuration
      const didSeek = seekPendingRef.current
      seekPendingRef.current = false
      const driveElapsed = driveReadyRef.current ? Math.min(elapsedMs, driveDuration) : 0
      const routeProgress = driveDuration > 0 ? THREE.MathUtils.clamp(driveElapsed / driveDuration, 0, 1) : 0
      if (seekRef.current) seekRef.current.value = String(Math.round(routeProgress * 10000))
      const travelled = route ? routeProgress * route.length : 0
      const qualityIndex = Math.min(Math.floor(routeProgress * qualities.length), qualities.length - 1)
      const currentQuality = qualities[qualityIndex] ?? 1
      if (driveReadyRef.current && currentQuality !== lastDisplayedQuality) {
        lastDisplayedQuality = currentQuality
        setDisplayedQuality(currentQuality)
      }

      if (road) road.visible = driveReadyRef.current && route !== null
      if (road && route) {
        const currentPoint = route.curve.getPointAt(routeProgress)
        const currentTangent = route.curve.getTangentAt(routeProgress).normalize()
        const currentHeading = Math.atan2(currentTangent.x, currentTangent.z)
        road.rotation.y = -currentHeading

        if (didSeek || (now - lastMapUpdate >= 100 && Math.abs(routeProgress - lastMapProgress) > 0.000001)) {
          positionCallbackRef.current({
            lat: route.origin.lat + currentPoint.z / 110_540,
            lon: route.origin.lon + currentPoint.x / route.metersPerLongitudeDegree,
            bearing: (THREE.MathUtils.radToDeg(currentHeading) + 360) % 360,
          })
          lastMapUpdate = now
          lastMapProgress = routeProgress
        }
        placeRoad(route, progress, now)
        updateRoadTiles(route, travelled)
      } else {
        smoothedSpeed = THREE.MathUtils.damp(smoothedSpeed, 0, 6, deltaSeconds)
      }

      if (readoutRef.current) {
        readoutRef.current.textContent = motionSample ? `Hitrost: ${smoothedSpeed.toFixed(1)} km/h` : ''
      }

      updateVehicleBody(motionSample, deltaSeconds)
      if (carModel) {
        updateWheels(carModel, ready, deltaSeconds)
        if (drivenGround) updateGround(drivenGround, carModel, ready, motionSample?.vibration ?? 0)
      if (vehicleRig) {
        const targetPitch = driveReadyRef.current && motionSample
          ? THREE.MathUtils.clamp(motionSample.pitch * 0.45, -0.12, 0.12)
          : 0
        const targetRoll = driveReadyRef.current && motionSample
          ? THREE.MathUtils.clamp(motionSample.roll * 0.45, -0.1, 0.1)
          : 0
        const targetBounce = driveReadyRef.current && motionSample
          ? THREE.MathUtils.clamp(motionSample.bounce * 0.012, -0.045, 0.06)
          : 0
        const damping = didSeek ? 1 : 1 - Math.exp(-8 * deltaSeconds)

        vehicleRig.rotation.x = THREE.MathUtils.lerp(vehicleRig.rotation.x, targetPitch, damping)
        vehicleRig.rotation.z = THREE.MathUtils.lerp(vehicleRig.rotation.z, -targetRoll, damping)
        vehicleRig.position.set(
          0,
          THREE.MathUtils.lerp(vehicleRig.position.y, CAR_BASE_Y + targetBounce, damping),
          0,
        )
      }
      updateDirectionArrow(motionSample, deltaSeconds)

      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    const onResize = () => {
      const width = element.clientWidth
      const height = element.clientHeight
      if (width === 0 || height === 0) return
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height)
    }
    const observer = new ResizeObserver(onResize)
    observer.observe(element)

    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      disposeScene(scene)
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [])

  return (
    <div ref={mountRef} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      {driveReady && !loading && !loadError && <label style={{
        position: 'absolute', bottom: 16, left: 16, right: 16, zIndex: 2,
        display: 'flex', alignItems: 'center', gap: 12, padding: '7px 11px', borderRadius: 8,
        color: '#f4f8fc', background: 'rgba(5, 12, 24, 0.78)', fontSize: 13,
      }}>
         <div style={{ ...OVERLAY_BOX, ...(compact ? { top: 8, right: 46 } : { top: 16, right: 16 }) }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: ROAD_COLORS[displayedQuality] }} />
            {ROAD_LABELS[displayedQuality]}
          </div>
          <div ref={readoutRef} style={{ fontVariantNumeric: 'tabular-nums' }} />
          <SettingSlider label="Podlaga" value={heightGain} range={GROUND_HEIGHT_GAIN} onChange={setHeightGain} />
          <SettingSlider label="Odskok" value={bounceBoost} range={CAR_BOUNCE_BOOST} onChange={setBounceBoost} />
          <SettingSlider label="Predvajanje" value={playbackSpeed} range={PLAYBACK_SPEED} onChange={setPlaybackSpeed} />
        </div>
        Položaj v posnetku
        <input
          ref={seekRef}
          type="range"
          min={0}
          max={10000}
          defaultValue={0}
          style={{ flex: 1, minWidth: 0 }}
          onChange={event => {
            const progress = event.currentTarget.valueAsNumber / 10000
            playRef.current = { start: performance.now() - progress * durationRef.current, idx: 0 }
            seekPendingRef.current = true
          }}
        />
      </label>}
      {driveReady && <div style={{
        position: 'absolute', top: 16, left: 16, zIndex: 2,
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '7px 11px', borderRadius: 8,
        color: '#f4f8fc', background: 'rgba(5, 12, 24, 0.78)',
        border: '1px solid rgba(255,255,255,0.12)',
        boxShadow: '0 4px 18px rgba(0,0,0,0.24)',
        pointerEvents: 'none', fontSize: 13, fontWeight: 600,
      }}>
        <span style={{ width: 9, height: 9, borderRadius: '50%', background: ROAD_COLORS[displayedQuality] }} />
        {ROAD_LABELS[displayedQuality]}
      </div>}
      {driveReady && <div ref={readoutRef} style={{
        position: 'absolute', top: 56, left: 16, zIndex: 2,
        padding: '7px 11px', borderRadius: 8,
        color: '#f4f8fc', background: 'rgba(5, 12, 24, 0.78)',
        border: '1px solid rgba(255,255,255,0.12)',
        boxShadow: '0 4px 18px rgba(0,0,0,0.24)',
        pointerEvents: 'none', fontSize: 13, fontWeight: 600,
        fontVariantNumeric: 'tabular-nums', lineHeight: 1.5,
        whiteSpace: 'pre',
      }} />}
      {(loading || loadError) && (
        <div style={{
          position: 'absolute', inset: 0, zIndex: 3,
          display: 'grid', placeItems: 'center',
          color: '#d8e6f5', background: 'rgba(6, 11, 22, 0.88)',
          pointerEvents: 'none', fontSize: 14,
        }}>
          {loadError ?? 'Nalagam 3D modele ceste …'}
        </div>
      )}
    </div>
  )
}
