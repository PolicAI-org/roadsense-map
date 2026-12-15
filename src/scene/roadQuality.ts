export type RoadQuality = 1 | 2 | 3

export const ROAD_QUALITIES: RoadQuality[] = [1, 2, 3]
export const ROAD_LABELS: Record<RoadQuality, string> = {
  1: 'Lepa cesta',
  2: 'Slaba cesta',
  3: 'Zelo slaba cesta',
}
export const ROAD_COLORS: Record<RoadQuality, string> = {
  1: '#00e676',
  2: '#ff9d24',
  3: '#ef4444',
}
