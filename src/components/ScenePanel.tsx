import Scene from './Scene'
import type { PlaybackPosition } from '../playback'
import type { SurroundingFeature } from '../surroundings'

export default function ScenePanel({ fileId, onPositionChange, surroundings }: {
  fileId: number | null
  onPositionChange: (position: PlaybackPosition | null) => void
  surroundings: SurroundingFeature[]
}) {
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Scene fileId={fileId} onPositionChange={onPositionChange} surroundings={surroundings} />
    </div>
  )
}
