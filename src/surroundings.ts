import type { Polygon } from 'geojson'

export type SurroundingFeature = {
  kind: 'building' | 'green' | 'water'
  coordinates: Polygon['coordinates']
  height: number
}
