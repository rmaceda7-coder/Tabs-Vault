import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { byName, byTitle, type Band, type SongMeta, type StoredSong, type VaultBackend } from './types'

/** Library in the browser's IndexedDB. Used by the web build and as the migration source. */

interface VaultDB extends DBSchema {
  bands: { key: string; value: Band }
  songs: { key: string; value: SongMeta; indexes: { byBand: string } }
  files: { key: string; value: { id: string; gp: Uint8Array } }
}

export class IndexedDbBackend implements VaultBackend {
  readonly kind = 'indexeddb' as const
  private dbPromise: Promise<IDBPDatabase<VaultDB>> | null = null

  private readonly name: string

  constructor(name = 'tabsvault') {
    this.name = name
  }

  private db() {
    this.dbPromise ??= openDB<VaultDB>(this.name, 1, {
      upgrade(d) {
        d.createObjectStore('bands', { keyPath: 'id' })
        d.createObjectStore('songs', { keyPath: 'id' }).createIndex('byBand', 'bandId')
        d.createObjectStore('files', { keyPath: 'id' })
      },
    })
    return this.dbPromise
  }

  async listBands() {
    return (await (await this.db()).getAll('bands')).sort(byName)
  }

  async saveBand(band: Band) {
    await (await this.db()).put('bands', band)
  }

  async deleteBand(id: string) {
    const tx = (await this.db()).transaction(['bands', 'songs'], 'readwrite')
    for (const s of await tx.objectStore('songs').index('byBand').getAll(id)) {
      await tx.objectStore('songs').put({ ...s, bandId: null })
    }
    await tx.objectStore('bands').delete(id)
    await tx.done
  }

  async listSongs() {
    return (await (await this.db()).getAll('songs')).sort(byTitle)
  }

  async getSong(id: string): Promise<StoredSong | null> {
    const d = await this.db()
    const [meta, file] = await Promise.all([d.get('songs', id), d.get('files', id)])
    return meta && file ? { meta, gp: file.gp } : null
  }

  async saveSong(meta: SongMeta, gp: Uint8Array) {
    const tx = (await this.db()).transaction(['songs', 'files'], 'readwrite')
    await tx.objectStore('songs').put(meta)
    await tx.objectStore('files').put({ id: meta.id, gp })
    await tx.done
  }

  async deleteSong(id: string) {
    const tx = (await this.db()).transaction(['songs', 'files'], 'readwrite')
    await tx.objectStore('songs').delete(id)
    await tx.objectStore('files').delete(id)
    await tx.done
  }
}
