import Scene from './Scene'

export default function ScenePanel({ fileId }: { fileId: number | null }) {
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Scene fileId={fileId} />
    </div>
  )
}