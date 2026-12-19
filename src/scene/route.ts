import * as THREE from 'three'
import type { Motion } from './motion'
import type { RoadQuality } from './roadQuality'

type Coordinate = { lat: number; lon: number; quality: number; ts: number | null }
export type RouteData = {
  curve: THREE.CatmullRomCurve3
  length: number
  qualities: RoadQuality[]
  origin: { lat: number; lon: number }
  metersPerLongitudeDegree: number
  times: number[]
  cumulativeDistance: number[]
}
export type Timeline = { t0: number; duration: number }

const ROAD_SPEED = 3.2
export const METERS_PER_LATITUDE_DEGREE = 110_540
const METERS_PER_LONGITUDE_DEGREE_AT_EQUATOR = 111_320
const STEER_CURVATURE_SPAN = 2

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

export function buildRoute(coordinates: Coordinate[]): RouteData | null {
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
    qualities.push(point.quality >= 3 ? 3 : point.quality >= 2 ? 2 : 1)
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
  const lo = times.findLastIndex(t => t <= time)
  const hi = lo + 1
  const span = times[hi] - times[lo]
  const f = span > 0 ? (time - times[lo]) / span : 0
  return (cumulativeDistance[lo] + (cumulativeDistance[hi] - cumulativeDistance[lo]) * f) / length
}

export function qualityIndexAt(route: RouteData, distance: number): number {
  const { cumulativeDistance: cumulative } = route
  const low = THREE.MathUtils.clamp(cumulative.findLastIndex(d => d <= distance), 0, cumulative.length - 2)
  const high = low + 1
  return distance - cumulative[low] > cumulative[high] - distance ? high : low
}

export function buildTimeline(motion: Motion[], route: RouteData | null): Timeline {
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

export function progressAtTime(route: RouteData, timeline: Timeline, time: number): number {
  if (route.times.length > 1) return routeProgressAt(route, time)
  return timeline.duration > 0 ? THREE.MathUtils.clamp((time - timeline.t0) / timeline.duration, 0, 1) : 0
}

export function timeAtDistance(route: RouteData, timeline: Timeline, distance: number): number {
  const clamped = THREE.MathUtils.clamp(distance, 0, route.length)
  const { times, cumulativeDistance } = route
  if (times.length > 1) {
    const last = times.length - 1
    if (clamped <= cumulativeDistance[0]) return times[0]
    if (clamped >= cumulativeDistance[last]) return times[last]
    let lo = 0
    let hi = last
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (cumulativeDistance[mid] <= clamped) lo = mid
      else hi = mid
    }
    const span = cumulativeDistance[hi] - cumulativeDistance[lo]
    const f = span > 0 ? (clamped - cumulativeDistance[lo]) / span : 0
    return times[lo] + (times[hi] - times[lo]) * f
  }
  return route.length > 0 ? timeline.t0 + (clamped / route.length) * timeline.duration : timeline.t0
}

export function routeCurvatureAt(route: RouteData, progress: number): number {
  const span = Math.min(STEER_CURVATURE_SPAN, route.length / 4) / route.length
  const progressA = Math.max(0, progress - span)
  const progressB = Math.min(1, progress + span)
  const tangentA = route.curve.getTangentAt(progressA)
  const tangentB = route.curve.getTangentAt(progressB)
  const headingChange = THREE.MathUtils.euclideanModulo(
    Math.atan2(tangentB.x, tangentB.z) - Math.atan2(tangentA.x, tangentA.z) + Math.PI,
    Math.PI * 2,
  ) - Math.PI
  const distance = (progressB - progressA) * route.length
  return distance > 0 ? headingChange / distance : 0
}
