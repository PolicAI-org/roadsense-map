import { useEffect, useRef, useState } from 'react'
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


type PacketData = { t: number; sensor: 'accel' | 'gyro'; x: number; y: number; z: number }
type Motion = {
  t: number
  pitch: number; roll: number; yaw: number; bounce: number
  rp: number; rr: number; ry: number
}
type RoadQuality = 1 | 2 | 3
type Coordinate = { lat: number; lon: number; quality: number }
type RouteData = {
  curve: THREE.CatmullRomCurve3
  length: number
  qualities: RoadQuality[]
  origin: { lat: number; lon: number }
  metersPerLongitudeDegree: number
}
type RoadTile = {
  root: THREE.Group
  variants: Record<RoadQuality, THREE.Object3D>
  quality: RoadQuality
}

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

const ROAD_TILE_SPACING = 3
const ROAD_TILE_COUNT = 13
const ROAD_SPEED = 3.2
const CAR_BASE_Y = 0.035
const TRAIL_MAX_POINTS = 600
const TRAIL_LENGTH = 14
const TRAIL_REAR_OFFSET = 2.0
const TRAIL_BASE_Y = 0.06
const TRAIL_HALF_WIDTH = 0.06
const TRAIL_Y_GAIN = 4
const TRAIL_X_GAIN = 2
const TRAIL_MIN_STEP = 0.04
const Y_AXIS = new THREE.Vector3(0, 1, 0)

function clampQuality(value: number): RoadQuality {
  if (value >= 3) return 3
  if (value >= 2) return 2
  return 1
}

function buildRoute(coordinates: Coordinate[]): RouteData | null {
  const valid = coordinates.filter(point => (
    Number.isFinite(point.lat) && Number.isFinite(point.lon)
  ))
  if (valid.length < 2) return null

  const origin = valid[0]
  const latitudeRadians = origin.lat * Math.PI / 180
  const metersPerLongitudeDegree = 111_320 * Math.cos(latitudeRadians)
  const points: THREE.Vector3[] = []
  const qualities: RoadQuality[] = []

  valid.forEach(point => {
    const local = new THREE.Vector3(
      (point.lon - origin.lon) * metersPerLongitudeDegree,
      0,
      (point.lat - origin.lat) * 110_540,
    )
    const previous = points[points.length - 1]
    if (previous && previous.distanceToSquared(local) < 0.25) return
    points.push(local)
    qualities.push(clampQuality(point.quality))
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
  curve.arcLengthDivisions = Math.min(5000, Math.max(200, smoothed.length * 4))
  curve.updateArcLengths()
  const length = curve.getLength()
  return length >= 1
    ? { curve, length, qualities, origin, metersPerLongitudeDegree }
    : null
}

const GYRO_DPS_PER_LSB = 0.00875
const GYRO_RAD_PER_LSB = GYRO_DPS_PER_LSB * Math.PI / 180
const ACCEL_MS2_PER_LSB = 0.00098 * 9.81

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

  const out: Motion[] = []
  let rp = 0, rr = 0, ry = 0
  let pitch = 0, roll = 0, yaw = 0, bounce = 0
  let lastGyroT: number | null = null

  for (const s of samples) {
    if (s.sensor === 'gyro') {
      rp = -s.x * GYRO_DPS_PER_LSB
      rr = -s.y * GYRO_DPS_PER_LSB
      ry =  s.z * GYRO_DPS_PER_LSB
      if (lastGyroT !== null) {
        const dt = (s.t - lastGyroT) / 1000
        pitch += -(s.x - gyroBias.x) * GYRO_RAD_PER_LSB * dt
        roll  += -(s.y - gyroBias.y) * GYRO_RAD_PER_LSB * dt
        yaw   +=  (s.z - gyroBias.z) * GYRO_RAD_PER_LSB * dt
      }
      lastGyroT = s.t
    } else {
      bounce = (s.z - accelMean.z) * ACCEL_MS2_PER_LSB
    }
    out.push({ t: s.t, pitch, roll, yaw, bounce, rp, rr, ry })
  }
  return out
}

function configureTexture(texture: THREE.Texture, renderer: THREE.WebGLRenderer) {
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
  renderer.initTexture(texture)
}

function materialName(material: THREE.Material | THREE.Material[]) {
  return (Array.isArray(material) ? material[0] : material).name
}

function prepareRoadModel(model: THREE.Group, texture: THREE.Texture, quality: RoadQuality) {
  const surface = new THREE.MeshStandardMaterial({
    map: texture,
    color: quality === 1 ? 0xffffff : quality === 2 ? 0xe7e2da : 0xd8d1c8,
    roughness: quality === 1 ? 0.82 : 0.98,
    metalness: 0,
  })
  const underside = new THREE.MeshStandardMaterial({ color: 0x26282a, roughness: 1 })
  const shoulder = new THREE.MeshStandardMaterial({
    color: quality === 1 ? 0x514b3d : 0x423a31,
    roughness: 1,
  })
  const replacedMaterials = new Set<THREE.Material>()

  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    const oldMaterials = Array.isArray(object.material) ? object.material : [object.material]
    oldMaterials.forEach(material => replacedMaterials.add(material))
    const name = materialName(object.material)
    object.material = name === 'Material.001'
      ? surface
      : name === 'Material.002'
        ? shoulder
        : underside
    object.receiveShadow = true
  })
  replacedMaterials.forEach(material => material.dispose())

  const box = new THREE.Box3().setFromObject(model)
  const center = box.getCenter(new THREE.Vector3())
  model.position.set(-center.x, -box.max.y, -center.z)
  return model
}

function prepareCar(
  car: THREE.Group,
  bodyTexture: THREE.Texture,
  lightsTexture: THREE.Texture,
  wheelTexture: THREE.Texture,
) {
  const body = new THREE.MeshStandardMaterial({ map: bodyTexture, roughness: 0.32, metalness: 0.2 })
  const wheel = new THREE.MeshStandardMaterial({ map: wheelTexture, roughness: 0.72, metalness: 0.08 })
  const optics = new THREE.MeshStandardMaterial({
    map: lightsTexture,
    roughness: 0.25,
    metalness: 0.15,
    emissive: 0xffffff,
    emissiveIntensity: 0.12,
  })
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x182535,
    roughness: 0.08,
    transmission: 0.35,
    transparent: true,
    opacity: 0.72,
  })
  const replacedMaterials = new Set<THREE.Material>()

  car.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    const oldMaterials = Array.isArray(object.material) ? object.material : [object.material]
    oldMaterials.forEach(material => replacedMaterials.add(material))
    const name = materialName(object.material)
    object.material = name === 'Body' ? body : name === 'Wheel' ? wheel : name === 'Optics' ? optics : glass
    object.castShadow = true
    object.receiveShadow = true
  })
  replacedMaterials.forEach(material => material.dispose())

  const box = new THREE.Box3().setFromObject(car)
  const center = box.getCenter(new THREE.Vector3())
  car.position.set(-center.x, -box.min.y, -center.z)
  return car
}

function disposeScene(scene: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()

  scene.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    geometries.add(object.geometry)
    const meshMaterials = Array.isArray(object.material) ? object.material : [object.material]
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
  onPositionChange: (position: PlaybackPosition | null) => void
  surroundings: SurroundingFeature[]
}) {
  const mountRef = useRef<HTMLDivElement>(null)
  const motionRef = useRef<Motion[]>([])
  const qualitiesRef = useRef<RoadQuality[]>([1])
  const routeRef = useRef<RouteData | null>(null)
  const surroundingsRef = useRef(surroundings)
  const driveReadyRef = useRef(false)
  const positionCallbackRef = useRef(onPositionChange)
  const playRef = useRef({ start: performance.now(), idx: 0 })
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
    surroundingsRef.current = surroundings
  }, [surroundings])

  useEffect(() => {
    let active = true
    motionRef.current = []
    qualitiesRef.current = [1]
    routeRef.current = null
    driveReadyRef.current = false
    positionCallbackRef.current(null)
    setDriveReady(false)
    playRef.current = { start: performance.now(), idx: 0 }
    setDisplayedQuality(1)
    if (fileId == null) return () => { active = false }

    Promise.all([
      window.electronAPI.getMotion(fileId),
      window.electronAPI.getCoordinatesByFile(fileId),
    ]).then(([accel, coordinates]) => {
      if (!active) return
      const route = buildRoute(coordinates)
      motionRef.current = toMotion(accel)
      routeRef.current = route
      qualitiesRef.current = route?.qualities ?? [1]
      playRef.current = { start: performance.now(), idx: 0 }
      driveReadyRef.current = route !== null
      setDriveReady(route !== null)
    }).catch(error => {
      console.error('Drive data load failed:', error)
    })

    return () => { active = false }
  }, [fileId])

  useEffect(() => {
    const element = mountRef.current
    if (!element) return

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

    type TrailPoint = { d: number; x: number; y: number; m: number }
    const trail: TrailPoint[] = []
    let trailStart = playRef.current.start

    const trailPositions = new Float32Array(TRAIL_MAX_POINTS * 2 * 3)
    const trailColors = new Float32Array(TRAIL_MAX_POINTS * 2 * 3)
    const trailGeometry = new THREE.BufferGeometry()
    trailGeometry.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3).setUsage(THREE.DynamicDrawUsage))
    trailGeometry.setAttribute('color', new THREE.BufferAttribute(trailColors, 3).setUsage(THREE.DynamicDrawUsage))
    const trailIndices: number[] = []
    for (let i = 0; i < TRAIL_MAX_POINTS - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3
      trailIndices.push(a, b, c, b, d, c)
    }
    trailGeometry.setIndex(trailIndices)
    trailGeometry.setDrawRange(0, 0)

    const trailMesh = new THREE.Mesh(
      trailGeometry,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    )
    trailMesh.frustumCulled = false
    trailMesh.visible = false
    scene.add(trailMesh)

    const trailGood = new THREE.Color(ROAD_COLORS[1])
    const trailBad = new THREE.Color(ROAD_COLORS[3])
    const trailTmp = new THREE.Color()

    const loadScene = async () => {
      try {
        const textureLoader = new THREE.TextureLoader()
        const objectLoader = new OBJLoader()
        const [
          car,
          goodRoad,
          badRoad,
          veryBadRoad,
          bodyTexture,
          lightsTexture,
          wheelTexture,
          goodTexture,
          badTexture,
          veryBadTexture,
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

        const templates: Record<RoadQuality, THREE.Group> = {
          1: prepareRoadModel(goodRoad, goodTexture, 1),
          2: prepareRoadModel(badRoad, badTexture, 2),
          3: prepareRoadModel(veryBadRoad, veryBadTexture, 3),
        }

        road = new THREE.Group()
        road.visible = false
        scene.add(road)
        for (let index = 0; index < ROAD_TILE_COUNT; index++) {
          const root = new THREE.Group()
          const variants: Record<RoadQuality, THREE.Object3D> = {
            1: templates[1].clone(true),
            2: templates[2].clone(true),
            3: templates[3].clone(true),
          }
          Object.values(variants).forEach(variant => {
            variant.visible = false
            root.add(variant)
          })
          variants[1].visible = true
          road.add(root)
          roadTiles.push({ root, variants, quality: 1 })
        }

        vehicleRig = new THREE.Group()
        vehicleRig.position.set(0, CAR_BASE_Y, 0)
        vehicleRig.add(prepareCar(car, bodyTexture, lightsTexture, wheelTexture))
        scene.add(vehicleRig)
        roadTiles.forEach(tile => Object.values(tile.variants).forEach(variant => { variant.visible = true }))
        renderer.compile(scene, camera)
        roadTiles.forEach(tile => Object.values(tile.variants).forEach(variant => { variant.visible = false }))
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

    const animate = () => {
      frame = requestAnimationFrame(animate)
      const now = performance.now()
      const deltaSeconds = Math.min((now - previousFrame) / 1000, 0.05)
      previousFrame = now
      const elapsedMs = now - playRef.current.start
      const motion = motionRef.current

      let playbackTime = 0
      let motionSample: Motion | null = null
      if (motion.length > 1) {
        const firstTime = motion[0].t
        const span = motion[motion.length - 1].t - firstTime
        if (span > 0) {
          playbackTime = Math.min(elapsedMs, span)
          const targetTime = firstTime + playbackTime
          const play = playRef.current
          if (targetTime < motion[play.idx].t) play.idx = 0
          while (play.idx < motion.length - 2 && motion[play.idx + 1].t <= targetTime) play.idx++

          const current = motion[play.idx]
          const next = motion[Math.min(play.idx + 1, motion.length - 1)]
          const interval = Math.max(1, next.t - current.t)
          const alpha = THREE.MathUtils.clamp((targetTime - current.t) / interval, 0, 1)
          motionSample = {
            t: targetTime,
            pitch: THREE.MathUtils.lerp(current.pitch, next.pitch, alpha),
            roll: THREE.MathUtils.lerp(current.roll, next.roll, alpha),
            yaw: THREE.MathUtils.lerp(current.yaw, next.yaw, alpha),
            bounce: THREE.MathUtils.lerp(current.bounce, next.bounce, alpha),
            rp: THREE.MathUtils.lerp(current.rp, next.rp, alpha),
            rr: THREE.MathUtils.lerp(current.rr, next.rr, alpha),
            ry: THREE.MathUtils.lerp(current.ry, next.ry, alpha),
          }
        }
      }

      const route = routeRef.current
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
        const rotatedPoint = currentPoint.clone().applyAxisAngle(Y_AXIS, -currentHeading)
        road.position.set(-rotatedPoint.x, 0, -rotatedPoint.z)

        const currentDistance = routeProgress * route.length
        const half = Math.floor(ROAD_TILE_COUNT / 2)
        roadTiles.forEach((tile, index) => {
          const tileDistance = currentDistance + (index - half) * ROAD_TILE_SPACING
          const visible = tileDistance >= 0 && tileDistance <= route.length
          tile.root.visible = visible
          if (!visible) return

          const tileProgress = THREE.MathUtils.clamp(tileDistance / route.length, 0, 1)
          const point = route.curve.getPointAt(tileProgress)
          const tangent = route.curve.getTangentAt(tileProgress).normalize()
          tile.root.position.copy(point)
          tile.root.rotation.y = Math.atan2(tangent.x, tangent.z)

          const sampleIndex = Math.min(Math.floor(tileProgress * qualities.length), qualities.length - 1)
          const quality = qualities[sampleIndex] ?? 1
          if (quality !== tile.quality || !tile.variants[quality].visible) {
            tile.quality = quality
            tile.variants[1].visible = quality === 1
            tile.variants[2].visible = quality === 2
            tile.variants[3].visible = quality === 3
          }
        })
      }

      if (readoutRef.current) {
        if (driveReadyRef.current && motionSample) {
          const deg = (rad: number) => (rad * 180 / Math.PI).toFixed(1)
          const rate = (v: number) => v.toFixed(1)
          readoutRef.current.textContent =
            `Nagib: ${deg(motionSample.pitch)}°   ${rate(motionSample.rp)} °/s\n` +
            `Prečni nagib: ${deg(motionSample.roll)}°   ${rate(motionSample.rr)} °/s\n` +
            `Smer: ${deg(motionSample.yaw)}°   ${rate(motionSample.ry)} °/s`
        } else {
          readoutRef.current.textContent = ''
        }
      }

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

      if (playRef.current.start !== trailStart || !driveReadyRef.current) {
        trail.length = 0
        trailStart = playRef.current.start
      }

      if (vehicleRig && driveReadyRef.current) {
        const last = trail[trail.length - 1]
        if (!last || travelled - last.d >= TRAIL_MIN_STEP) {
          const dy = vehicleRig.position.y - CAR_BASE_Y
          const m = Math.min(1, Math.max(
            Math.abs(dy) / 0.05,
            Math.abs(vehicleRig.rotation.x) / 0.12,
            Math.abs(vehicleRig.rotation.z) / 0.1,
          ))
          trail.push({ d: travelled, x: -vehicleRig.rotation.z * TRAIL_X_GAIN, y: TRAIL_BASE_Y + dy * TRAIL_Y_GAIN, m })
        }
        while (trail.length > TRAIL_MAX_POINTS || (trail.length > 0 && travelled - trail[0].d > TRAIL_LENGTH)) {
          trail.shift()
        }
      }

      trail.forEach((p, i) => {
        const z = -TRAIL_REAR_OFFSET - (travelled - p.d)
        const o = i * 6
        trailPositions[o]     = p.x - TRAIL_HALF_WIDTH
        trailPositions[o + 1] = p.y
        trailPositions[o + 2] = z
        trailPositions[o + 3] = p.x + TRAIL_HALF_WIDTH
        trailPositions[o + 4] = p.y
        trailPositions[o + 5] = z
        trailTmp.copy(trailGood).lerp(trailBad, p.m)
        trailColors[o] = trailColors[o + 3] = trailTmp.r
        trailColors[o + 1] = trailColors[o + 4] = trailTmp.g
        trailColors[o + 2] = trailColors[o + 5] = trailTmp.b
      })
      trailGeometry.attributes.position.needsUpdate = true
      trailGeometry.attributes.color.needsUpdate = true
      trailGeometry.setDrawRange(0, Math.max(0, (trail.length - 1) * 6))
      trailMesh.visible = trail.length > 1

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
