import { useRef, useCallback, useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import Map from './Map'
import Sidebar from './components/Sidebar'
import ScenePanel from './components/ScenePanel'
import type { PlaybackPosition } from './playback'
import type { SurroundingFeature } from './surroundings'

const PIP_MARGIN = 16
const PIP_MIN_W = 240
const PIP_MIN_H = 160
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))

export default function App() {
  const [refreshKey, setRefreshKey] = useState(0)
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null)
  type Bounds = [[number, number], [number, number]]
  const [boundsToFit, setBoundsToFit] = useState<Bounds | null>(null)
  const [visibleFileIds, setVisibleFileIds] = useState<number[]>([])
  const [playbackPosition, setPlaybackPosition] = useState<PlaybackPosition | null>(null)
  const [surroundings, setSurroundings] = useState<SurroundingFeature[]>([])

  const [swapped, setSwapped] = useState(false)
  const [pip, setPip] = useState({ w: 420, h: 300 })
  const areaRef = useRef<HTMLDivElement>(null)

  const handlePlaybackPosition = useCallback((position: PlaybackPosition | null) => {
    setPlaybackPosition(position)
  }, [])

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const area = areaRef.current!.getBoundingClientRect()

    const onMove = (ev: PointerEvent) => {
      setPip({
        w: clamp(area.right - PIP_MARGIN - ev.clientX, PIP_MIN_W, area.width - 2 * PIP_MARGIN),
        h: clamp(area.bottom - PIP_MARGIN - ev.clientY, PIP_MIN_H, area.height - 2 * PIP_MARGIN),
      })
    }
    const onUp = (ev: PointerEvent) => {
      handle.releasePointerCapture(ev.pointerId)
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
  }

  const fullStyle: React.CSSProperties = { position: 'absolute', inset: 0 }
  const pipStyle: React.CSSProperties = {
    position: 'absolute', right: PIP_MARGIN, bottom: PIP_MARGIN,
    width: pip.w, height: pip.h, zIndex: 10,
    border: '1px solid var(--border)', borderRadius: 8,
    overflow: 'hidden', boxShadow: 'var(--shadow-lg)',
  }

  const pipControls = (
    <>
      <div
        onPointerDown={startResize}
        style={{ position: 'absolute', top: 0, left: 0, width: 18, height: 18,
                 cursor: 'nwse-resize', zIndex: 20, touchAction: 'none' }}
      />
      <button
        onClick={() => setSwapped(s => !s)}
        title="Zamenjaj pogled"
        style={{ position: 'absolute', top: 8, right: 8, zIndex: 20, width: 30, height: 30,
                 display: 'grid', placeItems: 'center', borderRadius: 6, cursor: 'pointer',
                 background: 'rgba(5, 12, 24, 0.78)', color: '#f4f8fc',
                 border: '1px solid rgba(255,255,255,0.18)' }}
      >
        <ArrowLeftRight size={15} />
      </button>
    </>
  )

  return (
    <div style={{ width: '100vw', height: '100vh', display: 'flex' }}>
      <Sidebar
        refreshKey={refreshKey}
        setRefreshKey={setRefreshKey}
        onSelect={setSelectedFileId}
        onDelete={() => setRefreshKey(prev => prev + 1)}
        onVisibilityChange={setVisibleFileIds}
        onFitBounds={setBoundsToFit}
      />

      <div ref={areaRef} style={{ position: 'relative', flex: 1, minWidth: 0, height: '100vh' }}>
        <div style={swapped ? pipStyle : fullStyle}>
          <Map
            refreshKey={refreshKey}
            visibleFileIds={visibleFileIds}
            boundsToFit={boundsToFit}
            playbackPosition={playbackPosition}
            onSurroundingsChange={setSurroundings}
          />
          {swapped && pipControls}
        </div>

        <div style={swapped ? fullStyle : pipStyle}>
          <ScenePanel fileId={selectedFileId} compact={!swapped} onPositionChange={handlePlaybackPosition} surroundings={surroundings} />
          {!swapped && pipControls}
        </div>
      </div>
    </div>
  )
}
