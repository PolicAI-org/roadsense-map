import Scene from './Scene'
import type { PlaybackPosition } from '../playback'
import type { SurroundingFeature } from '../surroundings'

export default function ScenePanel({ fileId, compact, onPositionChange, surroundings }: {
  fileId: number | null
  compact: boolean
  onPositionChange: (position: PlaybackPosition | null) => void
  surroundings: SurroundingFeature[]
}) {
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Scene fileId={fileId} compact={compact} onPositionChange={onPositionChange} surroundings={surroundings} />
    </div>
  )
}
