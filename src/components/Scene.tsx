import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Pause, Play } from 'lucide-react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import type { PlaybackPosition } from '../playback'
import type { SurroundingFeature } from '../surroundings'
import { buildRoute, buildTimeline, METERS_PER_LATITUDE_DEGREE, progressAtTime, qualityIndexAt, routeCurvatureAt, type RouteData, type Timeline } from '../scene/route'
import { sampleMotion, toMotion, type Motion, type MotionState } from '../scene/motion'
import { configureTexture, disposeScene, prepareCar, prepareRoadModel, setTileQuality, type CarModel, type RoadTile } from '../scene/models'
import {
  CAR_BASE_Y,
  CAR_MAX_PITCH,
  CAR_MAX_ROLL,
  computeVehicleBounce,
  createDrivenGround,
  GROUND_AHEAD_LENGTH,
  GROUND_HEIGHT_GAIN,
  rebuildGroundMesh,
  recordGroundRow,
  resetDrivenGround,
  updateAheadGround,
  type DrivenGround,
} from '../scene/drivenGround'
import { buildSurroundings } from '../scene/surroundings3d'
import { ROAD_COLORS, ROAD_LABELS, ROAD_QUALITIES, type RoadQuality } from '../scene/roadQuality'
import SettingSlider from './SettingSlider'

import carModelUrl from '../assets/car.obj?url'
import carBodyTextureUrl from '../assets/CompactBlue.png'
import carLightsTextureUrl from '../assets/lights.jpg'
import carWheelTextureUrl from '../assets/wheel_C_Diffuse.png'
import goodRoadModelUrl from '../assets/roads/lepa_cesta_V2_3.obj?url'
import badRoadModelUrl from '../assets/roads/slab_odsek.obj?url'
import veryBadRoadModelUrl from '../assets/roads/zelo_slab_odsek.obj?url'
import goodRoadTextureUrl from '../assets/roads/lepa_cesta.jpg'
import badRoadTextureUrl from '../assets/roads/slaba_cesta.jpg'
import veryBadRoadTextureUrl from '../assets/roads/zelo_slaba_cesta.jpg'
import gravelTextureUrl from '../assets/roads/gravely.jpg'

// ---- tipi ----
type SpeedSample = { t: number; v: number }
type SensorReadoutRefs = {
  gyroX: HTMLSpanElement | null
  gyroY: HTMLSpanElement | null
  gyroZ: HTMLSpanElement | null
  accelX: HTMLSpanElement | null
  accelY: HTMLSpanElement | null
  accelZ: HTMLSpanElement | null
}

// ---- konstante ----
// cesta
const ROAD_TILE_SPACING = 3
const ROAD_TILE_COUNT = 13

// karoserija avtomobila
const CAR_BOUNCE_BOOST = { initial: 1, min: 0, max: 5, step: 0.25 } // pretiravanje poskakovanja avtomobila

// krmiljenje
const STEER_MAX = THREE.MathUtils.degToRad(35)

// predvajanje
const PLAYBACK_SPEED = { initial: 1, min: 0, max: 10, step: 0.25 }
const SEEK_STEPS = 10_000 //položaji za slider
const SENSOR_UI_UPDATE_MS = 100

// ostalo
const Y_AXIS = new THREE.Vector3(0, 1, 0)

function formatSensorValue(value: number, decimals: number, unit: string): string {
  const threshold = 0.5 * 10 ** -decimals
  const normalized = Math.abs(value) < threshold ? 0 : value
  return `${normalized.toFixed(decimals)} ${unit}`
}

const OVERLAY_BOX: CSSProperties = {
  position: 'absolute', zIndex: 2, width: 200, boxSizing: 'border-box',
  display: 'grid', gap: 6,
  padding: '8px 11px', borderRadius: 8,
  color: '#f4f8fc', background: 'rgba(5, 12, 24, 0.78)',
  border: '1px solid rgba(255,255,255,0.12)',
  boxShadow: '0 4px 18px rgba(0,0,0,0.24)',
  fontSize: 12, fontWeight: 600,
}

// ---- komponenta ----

export default function Scene({ fileId, compact, onPositionChange, surroundings }: {
  fileId: number | null
  compact: boolean
  onPositionChange: (position: PlaybackPosition | null) => void
  surroundings: SurroundingFeature[]
}) {
  const mountRef = useRef<HTMLDivElement>(null)
  const readoutRef = useRef<HTMLDivElement>(null)
  const sensorRefs = useRef<SensorReadoutRefs>({
    gyroX: null, gyroY: null, gyroZ: null,
    accelX: null, accelY: null, accelZ: null,
  })
  const seekRef = useRef<HTMLInputElement>(null)
  const motionRef = useRef<Motion[]>([])
  const gpsSpeedRef = useRef<SpeedSample[]>([])
  const timelineRef = useRef<Timeline>({ t0: 0, duration: 0 })
  const routeRef = useRef<RouteData | null>(null)
  const surroundingsRef = useRef(surroundings)
  const positionCallbackRef = useRef(onPositionChange)
  const playRef = useRef({ elapsedMs: 0, idx: 0 })
  const [heightGain, setHeightGain] = useState(GROUND_HEIGHT_GAIN.initial)
  const [bounceBoost, setBounceBoost] = useState(CAR_BOUNCE_BOOST.initial)
  const [aheadLength, setAheadLength] = useState(GROUND_AHEAD_LENGTH.initial)
  const [playbackSpeed, setPlaybackSpeed] = useState(PLAYBACK_SPEED.initial)
  const lastPlaybackSpeedRef = useRef(PLAYBACK_SPEED.initial)
  const settingsRef = useRef({ heightGain, bounceBoost, aheadLength, playbackSpeed })
  const [displayedQuality, setDisplayedQuality] = useState<RoadQuality>(1)
  const [sensorAvailability, setSensorAvailability] = useState({ gyro: false, accel: false })
  const [driveReady, setDriveReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    positionCallbackRef.current = onPositionChange
  }, [onPositionChange]) /*onPositionChange je za prikaz lokacije na zemljevidu*/

  useEffect(() => {
    surroundingsRef.current = surroundings
  }, [surroundings])

  useEffect(() => {
    settingsRef.current = { heightGain, bounceBoost, aheadLength, playbackSpeed }
  }, [heightGain, bounceBoost, aheadLength, playbackSpeed])

  useEffect(() => {
    let active = true
    motionRef.current = []
    gpsSpeedRef.current = []
    routeRef.current = null
    timelineRef.current = { t0: 0, duration: 0 }
    positionCallbackRef.current(null)
    setDriveReady(false)
    setSensorAvailability({ gyro: false, accel: false })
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
      setSensorAvailability({
        gyro: packets.some(p => p.sensor === 'gyro'),
        accel: packets.some(p => p.sensor === 'accel'),
      })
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

    let carModel: CarModel | null = null
    let drivenGround: DrivenGround | null = null
    let surroundingsGroup: THREE.Group | null = null
    let roadHalfWidth = 0
    let surroundingsRoute: RouteData | null = null
    let renderedFeatures: SurroundingFeature[] | null = null

    // ---- stanje med sličicami ----
    let disposed = false
    let frame = 0
    let previousFrame = performance.now()
    let lastMapUpdate = 0
    let lastSensorUpdate = 0
    let lastMapProgress = -1
    let lastDisplayedQuality: RoadQuality = 1
    let smoothedSpeed = 0
    let wheelAngle = 0
    let steerCurvature = 0
    let previousPlay = playRef.current

    const loadScene = async () => {
      try {
        const textureLoader = new THREE.TextureLoader()
        const objectLoader = new OBJLoader()
        const [
          car, goodRoad, badRoad, veryBadRoad,
          bodyTexture, lightsTexture, wheelTexture, goodTexture, badTexture, veryBadTexture, gravelTexture,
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
          textureLoader.loadAsync(gravelTextureUrl),
        ])

        if (disposed) return
        ;[bodyTexture, lightsTexture, wheelTexture, goodTexture, badTexture, veryBadTexture, gravelTexture]
          .forEach(texture => configureTexture(texture, renderer))

        const templates = {
          1: prepareRoadModel(goodRoad, goodTexture, gravelTexture, 1),
          2: prepareRoadModel(badRoad, badTexture, gravelTexture, 2),
          3: prepareRoadModel(veryBadRoad, veryBadTexture, gravelTexture, 3),
        }
        roadHalfWidth = Math.max(...ROAD_QUALITIES.map(quality =>
          new THREE.Box3().setFromObject(templates[quality]).getSize(new THREE.Vector3()).x / 2,
        ))
        for (let index = 0; index < ROAD_TILE_COUNT; index++) {
          const root = new THREE.Group()
          const variants = {
            1: templates[1].clone(true),
            2: templates[2].clone(true),
            3: templates[3].clone(true),
          }
          ROAD_QUALITIES.forEach(quality => root.add(variants[quality]))
          const tile: RoadTile = { root, variants, quality: 1 }
          setTileQuality(tile, 1)
          road.add(root)
          roadTiles.push(tile)
        }

        carModel = prepareCar(car, bodyTexture, lightsTexture, wheelTexture)
        vehicleRig.add(carModel.car)

        drivenGround = createDrivenGround(carModel)
        road.add(drivenGround.mesh, drivenGround.aheadMesh)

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
      const tangent = route.curve.getTangentAt(progress)
      const heading = Math.atan2(tangent.x, tangent.z)
      road.rotation.y = -heading
      road.position.copy(point).applyAxisAngle(Y_AXIS, -heading).negate()
      road.position.z += carModel?.rearAxleZ ?? 0

      if ((now - lastMapUpdate >= 100 || lastMapProgress < 0) && Math.abs(progress - lastMapProgress) > 0.000001) {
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
        const tangent = route.curve.getTangentAt(tileProgress)
        tile.root.rotation.y = Math.atan2(tangent.x, tangent.z)

        const quality = route.qualities[qualityIndexAt(route, tileDistance)] ?? 1
        if (quality !== tile.quality) setTileQuality(tile, quality)
      })
    }

    function updateVehicleBody(motion: MotionState | null, deltaSeconds: number) {
      const targetPitch = motion ? THREE.MathUtils.clamp(motion.pitch, -CAR_MAX_PITCH, CAR_MAX_PITCH) : 0
      const targetRoll = motion ? THREE.MathUtils.clamp(motion.roll, -CAR_MAX_ROLL, CAR_MAX_ROLL) : 0
      const targetBounce = motion ? computeVehicleBounce(motion.bounce, settingsRef.current.bounceBoost) : 0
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

    function updateSurroundings(route: RouteData | null) {
      if (route === surroundingsRoute && surroundingsRef.current === renderedFeatures) return
      if (surroundingsGroup) {
        road.remove(surroundingsGroup)
        disposeScene(surroundingsGroup)
      }
      surroundingsRoute = route
      renderedFeatures = surroundingsRef.current
      surroundingsGroup = route ? buildSurroundings(route, renderedFeatures, roadHalfWidth) : null
      if (surroundingsGroup) road.add(surroundingsGroup)
    }

    function updateGround(
      ground: DrivenGround,
      car: CarModel,
      route: RouteData | null,
      timeline: Timeline,
      motion: Motion[],
      playIdx: number,
      travelled: number,
      didSeek: boolean,
      vibration: number,
    ) {
      if (didSeek || !route) resetDrivenGround(ground)
      if (!route) return
      road.updateMatrixWorld()
      vehicleRig.updateMatrixWorld()
      const { heightGain, bounceBoost, aheadLength, playbackSpeed } = settingsRef.current
      const gainChanged = ground.heightGain !== heightGain
      const boostChanged = ground.bounceBoost !== bounceBoost
      const aheadChanged = ground.aheadLength !== aheadLength
      ground.heightGain = heightGain
      ground.bounceBoost = bounceBoost
      ground.aheadLength = aheadLength
      const prevRemaining = ground.remainingAhead
      const recorded = recordGroundRow(ground, road, car.wheelRadius, vibration, travelled)
      if (recorded || didSeek || gainChanged || boostChanged || aheadChanged || playbackSpeed > 0 || (aheadLength > 0 && ground.aheadMesh.geometry.drawRange.count === 0)) {
        updateAheadGround(ground, route, timeline, motion, playIdx, travelled)
      }
      const taperChanged = prevRemaining !== ground.remainingAhead && (prevRemaining < 1.5 || ground.remainingAhead < 1.5)
      if (recorded || gainChanged || taperChanged) rebuildGroundMesh(ground)
    }

    function updateSensorReadout(motion: MotionState | null, now: number, force: boolean) {
      const refs = sensorRefs.current
      const isEmpty = (refs.gyroX !== null && !refs.gyroX.textContent)
        || (refs.accelX !== null && !refs.accelX.textContent)
      if (!force && !isEmpty && now - lastSensorUpdate < SENSOR_UI_UPDATE_MS) return
      lastSensorUpdate = now

      if (refs.gyroX) refs.gyroX.textContent = motion ? formatSensorValue(motion.gyroX, 1, '°/s') : '—'
      if (refs.gyroY) refs.gyroY.textContent = motion ? formatSensorValue(motion.gyroY, 1, '°/s') : '—'
      if (refs.gyroZ) refs.gyroZ.textContent = motion ? formatSensorValue(motion.gyroZ, 1, '°/s') : '—'
      if (refs.accelX) refs.accelX.textContent = motion ? formatSensorValue(motion.accelX, 2, 'G') : '—'
      if (refs.accelY) refs.accelY.textContent = motion ? formatSensorValue(motion.accelY, 2, 'G') : '—'
      if (refs.accelZ) refs.accelZ.textContent = motion ? formatSensorValue(motion.accelZ, 2, 'G') : '—'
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
      const didSeek = play !== previousPlay
      previousPlay = play
      if (didSeek) lastMapProgress = -1
      const dampSeconds = didSeek ? Infinity : deltaSeconds
      play.elapsedMs = Math.min(play.elapsedMs + frameMs * playbackSpeed, timeline.duration)
      const playbackTime = timeline.t0 + play.elapsedMs
      if (seekRef.current && timeline.duration > 0) {
        seekRef.current.value = String(Math.round(play.elapsedMs / timeline.duration * SEEK_STEPS))
      }
      const motionSample = ready && motion.length > 0 ? sampleMotion(motion, play, playbackTime) : null

      road.visible = ready
      updateSurroundings(route)
      let travelled = 0
      if (route) {
        const progress = progressAtTime(route, timeline, playbackTime)
        travelled = progress * route.length
        steerCurvature = THREE.MathUtils.damp(steerCurvature, routeCurvatureAt(route, progress), 4, dampSeconds)

        const quality = route.qualities[qualityIndexAt(route, travelled)] ?? 1
        if (quality !== lastDisplayedQuality) {
          lastDisplayedQuality = quality
          setDisplayedQuality(quality)
        }
        placeRoad(route, progress, now)
        updateRoadTiles(route, travelled)
      }

      const gpsSpeed = gpsSpeedRef.current
      const speedIndex = Math.max(0, gpsSpeed.findLastIndex(sample => sample.t <= playbackTime))
      const speedSample = gpsSpeed[speedIndex] as SpeedSample | undefined
      smoothedSpeed = THREE.MathUtils.damp(smoothedSpeed, (speedSample?.v ?? 0) * 3.6, 6, dampSeconds)
      if (readoutRef.current) {
        readoutRef.current.textContent = speedSample ? `Hitrost: ${smoothedSpeed.toFixed(1)} km/h` : 'Ni podatkov'
        readoutRef.current.style.color = speedSample ? '' : ROAD_COLORS[3]
      }
      updateSensorReadout(motionSample, now, didSeek)

      updateVehicleBody(motionSample, dampSeconds)
      if (carModel) {
        updateWheels(carModel, ready, deltaSeconds)
        if (drivenGround) {
          updateGround(drivenGround, carModel, route, timeline, motion, play.idx, travelled, didSeek, motionSample?.vibration ?? 0)
        }
      }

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

  const handlePlaybackSpeedChange = (speed: number) => {
    if (speed > 0) lastPlaybackSpeedRef.current = speed
    setPlaybackSpeed(speed)
  }

  const togglePause = () => {
    if (playbackSpeed > 0) {
      lastPlaybackSpeedRef.current = playbackSpeed
      setPlaybackSpeed(0)
    } else {
      setPlaybackSpeed(lastPlaybackSpeedRef.current > 0 ? lastPlaybackSpeedRef.current : PLAYBACK_SPEED.initial)
    }
  }

  return (
    <div ref={mountRef} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      {driveReady && (
        <div style={{
          ...OVERLAY_BOX,
          pointerEvents: 'none',
          ...(compact
            ? { top: 18, left: 8, width: 146, padding: '6px 9px', fontSize: 11, gap: 4 }
            : { top: 16, left: 16, width: 170 }),
        }}>
          <div style={{ display: 'grid', gap: 2 }}>
            <div style={{ color: 'rgba(244, 248, 252, 0.7)' }}>Žiroskop</div>
            {sensorAvailability.gyro ? (
              (['X', 'Y', 'Z'] as const).map(axis => (
                <div key={axis} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontVariantNumeric: 'tabular-nums' }}>
                  <span style={{ color: 'rgba(244, 248, 252, 0.65)' }}>{axis}</span>
                  <span ref={el => { sensorRefs.current[`gyro${axis}`] = el }} />
                </div>
              ))
            ) : (
              <div style={{ color: ROAD_COLORS[3] }}>Ni podatkov</div>
            )}
          </div>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: compact ? 4 : 6, display: 'grid', gap: 2 }}>
            <div style={{ color: 'rgba(244, 248, 252, 0.7)' }}>Pospeškometer</div>
            {sensorAvailability.accel ? (
              (['X', 'Y', 'Z'] as const).map(axis => (
                <div key={axis} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontVariantNumeric: 'tabular-nums' }}>
                  <span style={{ color: 'rgba(244, 248, 252, 0.65)' }}>{axis}</span>
                  <span ref={el => { sensorRefs.current[`accel${axis}`] = el }} />
                </div>
              ))
            ) : (
              <div style={{ color: ROAD_COLORS[3] }}>Ni podatkov</div>
            )}
          </div>
        </div>
      )}
      {driveReady && (
        <div style={{ ...OVERLAY_BOX, ...(compact ? { top: 8, right: 46 } : { top: 16, right: 16 }) }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: ROAD_COLORS[displayedQuality] }} />
            {ROAD_LABELS[displayedQuality]}
          </div>
          <div ref={readoutRef} style={{ fontVariantNumeric: 'tabular-nums' }} />
          <SettingSlider label="Podlaga" value={heightGain} range={GROUND_HEIGHT_GAIN} onChange={setHeightGain} />
          <SettingSlider label="Napoved" value={aheadLength} range={GROUND_AHEAD_LENGTH} unit=" m" onChange={setAheadLength} />
          <SettingSlider label="Odskok" value={bounceBoost} range={CAR_BOUNCE_BOOST} onChange={setBounceBoost} />
          <SettingSlider label="Predvajanje" value={playbackSpeed} range={PLAYBACK_SPEED} onChange={handlePlaybackSpeedChange} />
        </div>
      )}
      {driveReady && !loading && !loadError && (
        <div style={{
          ...OVERLAY_BOX, width: 'auto', bottom: 16, left: 16, right: 16,
          display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <button
            type="button"
            onClick={togglePause}
            title={playbackSpeed === 0 ? 'Nadaljuj predvajanje' : 'Pavziraj predvajanje'}
            aria-label={playbackSpeed === 0 ? 'Nadaljuj predvajanje' : 'Pavziraj predvajanje'}
            style={{
              width: 26, height: 26, flexShrink: 0,
              display: 'grid', placeItems: 'center',
              borderRadius: 6, cursor: 'pointer', padding: 0,
              background: 'rgba(255,255,255,0.1)', color: '#f4f8fc',
              border: '1px solid rgba(255,255,255,0.18)',
            }}
          >
            {playbackSpeed === 0 ? <Play size={13} /> : <Pause size={13} />}
          </button>
          <label style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
            Položaj v posnetku
            <input
              ref={seekRef}
              type="range" min={0} max={SEEK_STEPS} defaultValue={0}
              onChange={event => {
                const progress = event.currentTarget.valueAsNumber / SEEK_STEPS
                playRef.current = { elapsedMs: progress * timelineRef.current.duration, idx: 0 }
              }}
              style={{ flex: 1, minWidth: 0, margin: 0, cursor: 'pointer' }}
            />
          </label>
        </div>
      )}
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
