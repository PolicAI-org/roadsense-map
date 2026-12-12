import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import modelUrl from '../assets/car_stolen.obj?url'

type Accel = { t: number; x: number; y: number; z: number }
type Motion = { t: number; pitch: number; roll: number; bounce: number }

function toMotion(samples: Accel[]): Motion[] {
  if (samples.length === 0) return []
  const tau = 0.5
  let gx = samples[0].x, gy = samples[0].y, gz = samples[0].z

  return samples.map((s, i) => {
    const dt = i === 0 ? 0 : (s.t - samples[i - 1].t) / 1000
    const a = dt / (tau + dt)
    gx += a * (s.x - gx)
    gy += a * (s.y - gy)
    gz += a * (s.z - gz)
    return {
      t: s.t,
      roll: Math.atan2(gx, gz),
      pitch: Math.atan2(-gy, Math.hypot(gx, gz)),
      bounce: s.z - gz,
    }
  })
}

function createCheckerFloor(size: number, squares = 20): THREE.Mesh {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#cccccc'
  ctx.fillRect(0, 0, 2, 2)
  ctx.fillStyle = '#444444'
  ctx.fillRect(0, 0, 1, 1)
  ctx.fillRect(1, 1, 1, 1)

  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.NearestFilter
  texture.repeat.set(squares / 2, squares / 2)

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshStandardMaterial({ map: texture, roughness: 1 }),
  )
  floor.rotation.x = -Math.PI / 2
  return floor
}

export default function Scene({ fileId }: { fileId: number | null }) {
  const mountRef = useRef<HTMLDivElement>(null)
  const motionRef = useRef<Motion[]>([])
  const playRef = useRef({ start: performance.now(), idx: 0 })

  useEffect(() => {
    motionRef.current = []
    if (fileId == null) return
    window.electronAPI.getAccel(fileId).then(samples => {
      motionRef.current = toMotion(samples)
      playRef.current = { start: performance.now(), idx: 0 }
    })
  }, [fileId])

  useEffect(() => {
    const el = mountRef.current!
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(60, el.clientWidth / el.clientHeight, 0.1, 1000)
    camera.position.set(2, 2, 4)

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(window.devicePixelRatio)
    renderer.setSize(el.clientWidth, el.clientHeight)
    el.appendChild(renderer.domElement)

    scene.add(new THREE.AmbientLight(0xffffff, 0.6))
    const sun = new THREE.DirectionalLight(0xffffff, 2)
    sun.position.set(5, 10, 5)
    scene.add(sun)

    const controls = new OrbitControls(camera, renderer.domElement)

    let model: THREE.Object3D | null = null
    let floorRef: THREE.Mesh | null = null
    new OBJLoader().load(
      modelUrl,
      obj => {
        model = obj
        scene.add(model)

        const box = new THREE.Box3().setFromObject(model)
        const center = box.getCenter(new THREE.Vector3())
        const size = box.getSize(new THREE.Vector3()).length()
        model.position.sub(center)

        const bottom = new THREE.Box3().setFromObject(model).min.y
        const floor = createCheckerFloor(size * 4)
        floor.position.y = bottom
        scene.add(floor)
        floorRef = floor

        camera.position.set(size * 0.6, size * 0.6, size * 0.9)
        controls.update()
      },
      undefined,
      err => console.error('Model load failed:', err),
    )

    let frame = 0
    let baseY = 0

    const PITCH_GAIN = 1, ROLL_GAIN = 1
    const BOUNCE_SCALE = 0.0001

    const animate = () => {
      frame = requestAnimationFrame(animate)

      const m = motionRef.current
      if (model && m.length > 1) {
        const play = playRef.current
        const span = m[m.length - 1].t - m[0].t
        const tt = m[0].t + ((performance.now() - play.start) % span)

        if (tt < m[play.idx].t) play.idx = 0
        while (play.idx < m.length - 1 && m[play.idx + 1].t <= tt) play.idx++
        const s = m[play.idx]

        model.position.x += (s.pitch * PITCH_GAIN - model.rotation.x) * 0.2
        model.position.z += (s.roll * ROLL_GAIN - model.rotation.z) * 0.2
        model.position.y += (baseY + s.bounce * BOUNCE_SCALE - model.position.y) * 0.3
      }

      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    const onResize = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (w === 0 || h === 0) return
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    const observer = new ResizeObserver(onResize)
    observer.observe(el)

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      model?.traverse(obj => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose()
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
          mats.forEach(m => m.dispose())
        }
      })
      if (floorRef) {
        floorRef.geometry.dispose()
        const mat = floorRef.material as THREE.MeshStandardMaterial
        mat.map?.dispose()
        mat.dispose()
      }
      renderer.dispose()
      el.removeChild(renderer.domElement)
    }
  }, [])

  return <div ref={mountRef} style={{ width: '100%', height: '100%' }} />
}