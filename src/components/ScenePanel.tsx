import Scene from './Scene'
import type { PlaybackPosition } from '../playback'

export default function ScenePanel({ fileId, onPositionChange }: {
  fileId: number | null
  onPositionChange: (position: PlaybackPosition | null) => void
}) {
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Scene fileId={fileId} onPositionChange={onPositionChange} />
    </div>
  )
}