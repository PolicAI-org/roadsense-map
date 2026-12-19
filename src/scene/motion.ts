import * as THREE from 'three'

type PacketData = { t: number; sensor: 'accel' | 'gyro'; x: number; y: number; z: number }
export type MotionState = {
  pitch: number
  roll: number
  bounce: number
  smoothBounce: number
  vibration: number
  gyroX: number
  gyroY: number
  gyroZ: number
  accelX: number
  accelY: number
  accelZ: number
}
export type Motion = MotionState & { t: number }

const GYRO_DPS_PER_LSB = 0.0175
const GYRO_RAD_PER_LSB = GYRO_DPS_PER_LSB * Math.PI / 180
const ACCEL_G_PER_LSB = 0.000061
const ACCEL_MS2_PER_LSB = ACCEL_G_PER_LSB * 9.81
const TILT_DECAY_S = 1.0
const BOUNCE_DAMP_LAMBDA = 8
const VIBRATION_DETREND_MS = 150 // v x ms oknu se odstrani povprečje tresljajev, da se izločijo vzponi v hrib, itd. in ostanejo samo tresljaji
const VIBRATION_WINDOW_MS = 250 // večje okno bolj zgladi barvo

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

export function toMotion(samples: PacketData[]): Motion[] {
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

  const firstGyro = samples.find(s => s.sensor === 'gyro')
  const firstAccel = samples.find(s => s.sensor === 'accel')

  const out: Motion[] = []
  let pitch = 0, roll = 0, bounce = 0, smoothBounce = 0, vibration = 0
  let gyroX = (firstGyro?.x ?? 0) * GYRO_DPS_PER_LSB
  let gyroY = (firstGyro?.y ?? 0) * GYRO_DPS_PER_LSB
  let gyroZ = (firstGyro?.z ?? 0) * GYRO_DPS_PER_LSB
  let accelX = (firstAccel?.x ?? 0) * ACCEL_G_PER_LSB
  let accelY = (firstAccel?.y ?? 0) * ACCEL_G_PER_LSB
  let accelZ = (firstAccel?.z ?? 0) * ACCEL_G_PER_LSB
  let accelIndex = 0
  let lastGyroT: number | null = null
  let lastAccelT: number | null = null

  for (const s of samples) {
    if (s.sensor === 'gyro') {
      if (lastGyroT !== null) {
        const dt = Math.max(0, (s.t - lastGyroT) / 1000)
        const leak = Math.exp(-dt / TILT_DECAY_S)
        pitch = pitch * leak + (s.y - gyroBias.y) * GYRO_RAD_PER_LSB * dt
        roll = roll * leak + (s.x - gyroBias.x) * GYRO_RAD_PER_LSB * dt
      }
      gyroX = s.x * GYRO_DPS_PER_LSB
      gyroY = s.y * GYRO_DPS_PER_LSB
      gyroZ = s.z * GYRO_DPS_PER_LSB
      lastGyroT = s.t
    } else {
      bounce = (s.z - accelMean.z) * ACCEL_MS2_PER_LSB
      if (lastAccelT !== null) {
        const dt = Math.max(0, (s.t - lastAccelT) / 1000)
        smoothBounce = THREE.MathUtils.damp(smoothBounce, bounce, BOUNCE_DAMP_LAMBDA, dt)
      } else {
        smoothBounce = bounce
      }
      lastAccelT = s.t
      vibration = vibrations[accelIndex++]
      accelX = s.x * ACCEL_G_PER_LSB
      accelY = s.y * ACCEL_G_PER_LSB
      accelZ = s.z * ACCEL_G_PER_LSB
    }
    out.push({ t: s.t, pitch, roll, bounce, smoothBounce, vibration, gyroX, gyroY, gyroZ, accelX, accelY, accelZ })
  }
  return out
}

export function sampleMotion(motion: Motion[], play: { idx: number }, time: number): MotionState {
  if (time < motion[play.idx].t) play.idx = 0
  while (play.idx < motion.length - 2 && motion[play.idx + 1].t <= time) play.idx++

  const current = motion[play.idx]
  const next = motion[Math.min(play.idx + 1, motion.length - 1)]
  const alpha = THREE.MathUtils.clamp((time - current.t) / Math.max(1, next.t - current.t), 0, 1)
  const lerp = (key: keyof MotionState) => THREE.MathUtils.lerp(current[key], next[key], alpha)
  return {
    pitch: lerp('pitch'), roll: lerp('roll'), bounce: lerp('bounce'),
    smoothBounce: lerp('smoothBounce'), vibration: lerp('vibration'),
    gyroX: lerp('gyroX'), gyroY: lerp('gyroY'), gyroZ: lerp('gyroZ'),
    accelX: lerp('accelX'), accelY: lerp('accelY'), accelZ: lerp('accelZ'),
  }
}
