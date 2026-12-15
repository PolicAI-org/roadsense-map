import Scene from './Scene'
import type { PlaybackPosition } from '../playback'

export default function ScenePanel({ fileId, compact, onPositionChange }: {
  fileId: number | null
  compact: boolean
  onPositionChange: (position: PlaybackPosition | null) => void
}) {
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Scene fileId={fileId} compact={compact} onPositionChange={onPositionChange} />
    </div>
  )
}