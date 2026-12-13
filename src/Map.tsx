import { useCallback, useEffect, useRef } from 'react'
import type { FeatureCollection, LineString } from 'geojson'
import maplibregl from 'maplibre-gl'
import type { GeoJSONSource } from 'maplibre-gl'
import type { PlaybackPosition } from './playback'
import 'maplibre-gl/dist/maplibre-gl.css'

type Coordinate = {
  lat: number
  lon: number
  quality: number
  file_id: number
}

function createPlaybackMarker() {
  const element = document.createElement('div')
  element.title = 'Trenutni položaj 3D-prikaza'
  element.style.width = '34px'
  element.style.height = '34px'
  element.style.display = 'grid'
  element.style.placeItems = 'center'
  element.style.borderRadius = '50%'
  element.style.background = 'rgba(8, 18, 35, 0.9)'
  element.style.border = '2px solid #ffffff'
  element.style.boxShadow = '0 3px 12px rgba(0, 0, 0, 0.45)'
  element.style.pointerEvents = 'none'

  const arrow = document.createElement('div')
  arrow.style.width = '0'
  arrow.style.height = '0'
  arrow.style.borderLeft = '7px solid transparent'
  arrow.style.borderRight = '7px solid transparent'
  arrow.style.borderBottom = '17px solid #2f8cff'
  arrow.style.filter = 'drop-shadow(0 1px 1px rgba(0, 0, 0, 0.5))'
  arrow.style.transform = 'translateY(-1px)'
  element.appendChild(arrow)
  return element
}

export default function Map({ refreshKey, visibleFileIds, boundsToFit, playbackPosition }: {
  refreshKey: number
  visibleFileIds: number[]
  boundsToFit: [[number, number], [number, number]] | null
  playbackPosition: PlaybackPosition | null
}) {
  const mapContainer = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const playbackMarkerRef = useRef<maplibregl.Marker | null>(null)
  const reloadRoadDataRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    if (boundsToFit && mapRef.current) {
      mapRef.current.fitBounds(boundsToFit, { padding: 60, maxZoom: 16 })
    }
  }, [boundsToFit])

  useEffect(() => {
    const map = mapRef.current
    const hasValidPosition = playbackPosition
      && Number.isFinite(playbackPosition.lat)
      && Number.isFinite(playbackPosition.lon)
      && Number.isFinite(playbackPosition.bearing)

    if (!map || !playbackPosition || !hasValidPosition) {
      playbackMarkerRef.current?.remove()
      playbackMarkerRef.current = null
      return
    }

    if (!playbackMarkerRef.current) {
      playbackMarkerRef.current = new maplibregl.Marker({
        element: createPlaybackMarker(),
        anchor: 'center',
        rotationAlignment: 'map',
        pitchAlignment: 'map',
      })
        .setLngLat([playbackPosition.lon, playbackPosition.lat])
        .setRotation(playbackPosition.bearing)
        .addTo(map)
      return
    }

    playbackMarkerRef.current
      .setLngLat([playbackPosition.lon, playbackPosition.lat])
      .setRotation(playbackPosition.bearing)
  }, [playbackPosition])

  const reloadRoadData = useCallback(async () => {
    if (!mapRef.current) return

    const data: Coordinate[] = await window.electronAPI.getCoordinates()
    const visibleIds = new Set(visibleFileIds)
    const segments: FeatureCollection<LineString> = {
      type: 'FeatureCollection',
      features: [],
    }

    for (let index = 0; index < data.length - 1; index++) {
      const current = data[index]
      const next = data[index + 1]
      if (!visibleIds.has(current.file_id) || current.file_id !== next.file_id) continue

      segments.features.push({
        type: 'Feature',
        properties: { quality: current.quality },
        geometry: {
          type: 'LineString',
          coordinates: [
            [current.lon, current.lat],
            [next.lon, next.lat],
          ],
        },
      })
    }

    const source = mapRef.current.getSource('road') as GeoJSONSource
    if (source && 'setData' in source) source.setData(segments)
  }, [visibleFileIds])

  useEffect(() => {
    reloadRoadDataRef.current = reloadRoadData
  }, [reloadRoadData])

  useEffect(() => {
    if (!mapContainer.current) return

    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: 'https://tiles.stadiamaps.com/styles/alidade_smooth.json?api_key=0b26ce5e-de8e-4525-9cc3-3cbeff7d5c05',
      center: [14.5058, 46.0569],
      zoom: 7,
    })
    mapRef.current = map

    map.on('load', async () => {
      map.addSource('road', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      map.addLayer({
        id: 'road-layer',
        type: 'line',
        source: 'road',
        paint: {
          'line-width': 4,
          'line-color': [
            'interpolate',
            ['linear'],
            ['get', 'quality'],
            1, '#00ff00',
            2, '#ffff00',
            3, '#ff0000',
          ],
        },
      })
      await reloadRoadDataRef.current()
    })

    return () => {
      playbackMarkerRef.current?.remove()
      playbackMarkerRef.current = null
      mapRef.current = null
      map.remove()
    }
  }, [])

  useEffect(() => {
    void reloadRoadData()
  }, [refreshKey, reloadRoadData])

  return (
    <div
      ref={mapContainer}
      style={{ width: '100%', height: '100%', flex: 3 }}
    />
  )
}