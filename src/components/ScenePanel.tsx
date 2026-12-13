import { useRef, useState } from 'react'
import Scene from './Scene'
import type { PlaybackPosition } from '../playback'

export default function ScenePanel({ fileId, onPositionChange }: {
  fileId: number | null
  onPositionChange: (position: PlaybackPosition | null) => void
}) {
  const [width, setWidth] = useState(500)
  const dragging = useRef(false)

  const onMouseDown = () => {
    dragging.current = true
    const onMove = (event: MouseEvent) => {
      if (!dragging.current) return
      setWidth(Math.min(Math.max(window.innerWidth - event.clientX, 250), window.innerWidth - 300))
    }
    const onUp = () => {
      dragging.current = false
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div style={{ position: 'relative', width, height: '100vh', flexShrink: 0 }}>
      <div
        onMouseDown={onMouseDown}
        style={{
          position: 'absolute', left: 0, top: 0, bottom: 0, width: 6,
          cursor: 'col-resize', zIndex: 10, background: 'var(--border)',
        }}
      />
      <Scene fileId={fileId} onPositionChange={onPositionChange} />
    </div>
  )
}