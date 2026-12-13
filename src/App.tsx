import { useCallback, useState } from 'react'
import Map from './Map'
import Sidebar from './components/Sidebar'
import ScenePanel from './components/ScenePanel'
import type { PlaybackPosition } from './playback'

export default function App() {
  const [refreshKey, setRefreshKey] = useState(0)
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null)
  type Bounds = [[number, number], [number, number]]
  const [boundsToFit, setBoundsToFit] = useState<Bounds | null>(null)
  const [visibleFileIds, setVisibleFileIds] = useState<number[]>([])
  const [playbackPosition, setPlaybackPosition] = useState<PlaybackPosition | null>(null)

  const handlePlaybackPosition = useCallback((position: PlaybackPosition | null) => {
    setPlaybackPosition(position)
  }, [])

  return (
    <div style={{ width: '100vw', height: '100vh', display: 'flex' }}>
      <Sidebar
        refreshKey={refreshKey}
        setRefreshKey={setRefreshKey}
        onSelect={(id) => setSelectedFileId(id)}
        onDelete={() => setRefreshKey(previous => previous + 1)}
        onVisibilityChange={setVisibleFileIds}
        onFitBounds={setBoundsToFit}
      />
      <Map
        refreshKey={refreshKey}
        visibleFileIds={visibleFileIds}
        boundsToFit={boundsToFit}
        playbackPosition={playbackPosition}
      />
      <div style={{ flex: 1, height: '100vh' }}>
        <ScenePanel fileId={selectedFileId} onPositionChange={handlePlaybackPosition} />
      </div>
    </div>
  )
}