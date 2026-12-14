import { ipcRenderer, contextBridge } from 'electron'

// --------- Expose some API to the Renderer process ---------
contextBridge.exposeInMainWorld('ipcRenderer', {
  on(...args: Parameters<typeof ipcRenderer.on>) {
    const [channel, listener] = args
    return ipcRenderer.on(channel, (event, ...args) => listener(event, ...args))
  },
  off(...args: Parameters<typeof ipcRenderer.off>) {
    const [channel, ...omit] = args
    return ipcRenderer.off(channel, ...omit)
  },
  send(...args: Parameters<typeof ipcRenderer.send>) {
    const [channel, ...omit] = args
    return ipcRenderer.send(channel, ...omit)
  },
  invoke(...args: Parameters<typeof ipcRenderer.invoke>) {
    const [channel, ...omit] = args
    return ipcRenderer.invoke(channel, ...omit)
  },

  // You can expose other APTs you need here.
  // ...
})

contextBridge.exposeInMainWorld('electronAPI', {
  addMarker: (lat: number, lon: number) =>
    ipcRenderer.invoke('add-marker', lat, lon),

  getMarkers: () =>
    ipcRenderer.invoke('get-markers'),

  openFile: () =>
    ipcRenderer.invoke('dialog:open-file'),

  readFile: (path: string) =>
    ipcRenderer.invoke('read-file', path),

  importFile: (path: string) =>
    ipcRenderer.invoke('import-file', path) as Promise<{ rows: number; packets: number }>,
  
  insertRows: (rows: TableRow[], filepath: string, packets: Packet[] = []) =>
    ipcRenderer.invoke('insert-rows', rows, filepath, packets),

  getCoordinates: () =>
    ipcRenderer.invoke('get-coordinates'),

<<<<<<< HEAD
  getCoordinatesByFile: (fileId: number) =>
    ipcRenderer.invoke('get-coordinates-by-file', fileId) as Promise<{
      lat: number
      lon: number
      quality: number
    }[]>,
=======
  getCoordinatesByFile: (fileId: number) =>
    ipcRenderer.invoke('get-coordinates-by-file', fileId) as Promise<{
      lat: number
      lon: number
      quality: number
    }[]>,
>>>>>>> 04f13045556ffc752f59f39f89cefa2c3ba7ac23
  clearCoordinates: () =>
    ipcRenderer.invoke('clear-coordinates'),

  getFiles: () => 
    ipcRenderer.invoke('get-files'),

  deleteFile: (fileId: number) => 
    ipcRenderer.invoke('delete-file', fileId),

  renameFile: (fileId: number, newName: string) => 
    ipcRenderer.invoke('rename-file', fileId, newName),

  getFileStats: (fileId: number) =>
    ipcRenderer.invoke('get-file-stats', fileId),

  getGlobalStats: () =>
    ipcRenderer.invoke('get-global-stats'),

  getTheme: () =>
    ipcRenderer.invoke('get-theme'),

  onThemeChange: (callback: (theme: string) => void) => {
    ipcRenderer.on('theme-changed', (_event, theme) => callback(theme))
  },

  loadRoadFile: (path: string) =>
    ipcRenderer.invoke('load-road-file', path),

  getSectionStats: (fileId: number) =>
    ipcRenderer.invoke('get-section-stats', fileId) as Promise<SectionData[]>,

  exportFile: (fileId: number) =>
    ipcRenderer.invoke('export-file', fileId) as Promise<ExportResult>,

<<<<<<< HEAD
  getMotion: (fileId: number) =>
    ipcRenderer.invoke('get-motion', fileId) as Promise<MotionSample[]>,
=======
  getAccel: (fileId: number) =>
    ipcRenderer.invoke('get-accel', fileId) as Promise<{ t: number; x: number; y: number; z: number }[]>,
>>>>>>> 04f13045556ffc752f59f39f89cefa2c3ba7ac23
});

type MotionSample = { t: number; sensor: 'accel' | 'gyro'; x: number; y: number; z: number }

type TableRow = {
    lat: number
    lon: number
    quality: number
}

type SectionData = {
  id: number,
  section_name: string,
  min_lat: number,
  max_lat: number,
  min_lon: number,
  max_lon: number,
  high_count: number,
  medium_count: number,
  low_count: number,
}

type ExportResult =
  | {  ok: true; paths: string[] } 
  | { ok: false; error: 'not-found' | 'canceled' }

type Packet = {
  unix_ts_ms: number
  rel_ts_ms: number
  packet_counter: number
  sensor: 'gyro' | 'mag' | 'accel'
  x: number | null
  y: number | null
  z: number | null
  lat: number | null
  lon: number | null
  speed_ms: number | null
  gps_accuracy: number | null
  is_stale: boolean
}