import * as THREE from 'three'
import { ROAD_QUALITIES, type RoadQuality } from './roadQuality'

export type RoadTile = {
  root: THREE.Group
  variants: Record<RoadQuality, THREE.Object3D>
  quality: RoadQuality
}

export function configureTexture(texture: THREE.Texture, renderer: THREE.WebGLRenderer) {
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

export function prepareRoadModel(
  model: THREE.Group,
  texture: THREE.Texture,
  gravelTexture: THREE.Texture,
  quality: RoadQuality,
) {
  const surface = new THREE.MeshStandardMaterial({
    map: texture,
    color: quality === 1 ? 0xffffff : quality === 2 ? 0xe7e2da : 0xd8d1c8,
    roughness: quality === 1 ? 0.82 : 0.98,
    metalness: 0,
  })
  const underside = new THREE.MeshStandardMaterial({ map: gravelTexture, color: 0x7c7c7c, roughness: 0.8 })
  const shoulder = new THREE.MeshStandardMaterial({ color: quality === 1 ? 0x514b3d : 0x423a31, roughness: 1 })
  replaceMaterials(model, name => (name === 'Material.001' ? surface : name === 'Material.002' ? shoulder : underside))
  forEachMesh(model, mesh => { mesh.receiveShadow = true })

  const box = new THREE.Box3().setFromObject(model)
  const center = box.getCenter(new THREE.Vector3())
  model.position.set(-center.x, -box.max.y, -center.z)
  return model
}

export type CarModel = {
  car: THREE.Group
  wheels: THREE.Mesh[]
  wheelRadius: number
  rearAxleZ: number
  wheelbase: number
  frontWheels: { mesh: THREE.Mesh; x: number }[]
}

export function prepareCar(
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

export function createDirectionArrow(): THREE.Group {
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

export function setTileQuality(tile: RoadTile, quality: RoadQuality) {
  tile.quality = quality
  ROAD_QUALITIES.forEach(q => { tile.variants[q].visible = q === quality })
}

export function disposeScene(scene: THREE.Object3D) {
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
