// Music library stored on the device in IndexedDB so tracks stay available offline.

export type TrackMeta = { id: string; name: string; size: number; type: string; addedAt: number }
type TrackRecord = TrackMeta & { blob: Blob }

const DB_NAME = 'personal-os-music'
const STORE = 'tracks'

export const AUDIO_ACCEPT = 'audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac'

export function musicSupported() {
  return typeof indexedDB !== 'undefined'
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!musicSupported()) {
      reject(new Error('This browser does not support saving music offline.'))
      return
    }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Could not open music storage.'))
  })
}

function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('Music storage failed.'))
    tx.onabort = () => reject(tx.error || new Error('Music storage was cancelled.'))
  })
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Music storage failed.'))
  })
}

const cleanName = (filename: string) => filename.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Untitled track'

export async function listTracks(): Promise<TrackMeta[]> {
  const db = await openDb()
  try {
    const tx = db.transaction(STORE, 'readonly')
    const values = await requestResult(tx.objectStore(STORE).getAll() as IDBRequest<TrackRecord[]>)
    return values
      .map(({ id, name, size, type, addedAt }) => ({ id, name, size, type, addedAt }))
      .sort((a, b) => a.addedAt - b.addedAt)
  } finally {
    db.close()
  }
}

export async function addTracks(files: File[]): Promise<{ added: number; skipped: number }> {
  const db = await openDb()
  let added = 0
  let skipped = 0
  try {
    const tx = db.transaction(STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    for (const file of files) {
      const isAudio = file.type.startsWith('audio/') || /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i.test(file.name)
      if (!isAudio || file.size === 0) {
        skipped++
        continue
      }
      const record: TrackRecord = {
        id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        name: cleanName(file.name),
        size: file.size,
        type: file.type || 'audio/mpeg',
        addedAt: Date.now() + added,
        blob: file,
      }
      store.put(record)
      added++
    }
    await done(tx)
  } catch (err) {
    db.close()
    throw new Error('Could not save the music. The browser storage may be full.')
  }
  db.close()
  return { added, skipped }
}

export async function getTrackBlob(id: string): Promise<Blob | null> {
  const db = await openDb()
  try {
    const tx = db.transaction(STORE, 'readonly')
    const record = await requestResult(tx.objectStore(STORE).get(id) as IDBRequest<TrackRecord | undefined>)
    return record?.blob || null
  } finally {
    db.close()
  }
}

export async function removeTrack(id: string) {
  const db = await openDb()
  try {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(id)
    await done(tx)
  } finally {
    db.close()
  }
}

export function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const s = Math.floor(seconds % 60)
  const m = Math.floor(seconds / 60)
  return m + ':' + String(s).padStart(2, '0')
}
