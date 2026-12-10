import { loadScore, summarize } from '../core/io/gp'
import { isTauri } from '../platform/files'
import { FileBackend, type FsAdapter } from './fileBackend'
import { IndexedDbBackend } from './idbBackend'
import type { Band, SongMeta, StoredSong, VaultBackend } from './types'

export type { Band, SongMeta, StoredSong } from './types'

/**
 * Library facade used by the UI. In the native app (Windows / Android) songs are
 * stored as files in the app data folder; in a plain browser, in IndexedDB.
 */

let backend: VaultBackend | null = null
let initPromise: Promise<VaultBackend> | null = null
let storageLocation = 'Browser storage (IndexedDB)'

export const newId = () => crypto.randomUUID()

/** Builds metadata for a song file found on disk without a library entry. */
export function metaFromGp(id: string, gp: Uint8Array): SongMeta {
  const s = summarize(loadScore(gp))
  const now = Date.now()
  return { id, bandId: null, title: s.title, artist: s.artist, tempo: s.tempo, tags: ['recovered'], notes: '', tracks: s.tracks, createdAt: now, updatedAt: now }
}

const MIGRATED_MARKER = 'migrated-from-browser.txt'

/** Copies songs from browser storage into the file vault once, on first native start. */
export async function migrateFromIndexedDb(from: VaultBackend, to: VaultBackend, fs: FsAdapter): Promise<number> {
  if (await fs.exists(MIGRATED_MARKER)) return 0
  let count = 0
  const existing = new Set((await to.listSongs()).map((s) => s.id))
  const existingBands = new Set((await to.listBands()).map((b) => b.id))
  for (const band of await from.listBands()) if (!existingBands.has(band.id)) await to.saveBand(band)
  for (const meta of await from.listSongs()) {
    if (existing.has(meta.id)) continue
    const song = await from.getSong(meta.id)
    if (!song) continue
    await to.saveSong(song.meta, song.gp)
    count++
  }
  // Browser copy is left untouched as an extra safety net.
  await fs.writeText(MIGRATED_MARKER, `Migrated ${count} song(s) from browser storage on ${new Date().toISOString()}\n`)
  return count
}

export function initVault(): Promise<VaultBackend> {
  initPromise ??= (async () => {
    if (isTauri()) {
      const { createTauriFs } = await import('./tauriFs')
      const { fs, location } = await createTauriFs()
      const files = new FileBackend(fs, (id, gp) => {
        try { return metaFromGp(id, gp) } catch { return null }
      })
      try {
        await migrateFromIndexedDb(new IndexedDbBackend(), files, fs)
      } catch (e) {
        console.error('Migration from browser storage failed', e)
      }
      storageLocation = location
      backend = files
    } else {
      backend = new IndexedDbBackend()
    }
    return backend
  })()
  return initPromise
}

/** For tests: use a specific backend. */
export function _useBackend(b: VaultBackend) {
  backend = b
  initPromise = Promise.resolve(b)
}

const vault = () => initVault()

export const getStorageLocation = () => storageLocation
export const listBands = async (): Promise<Band[]> => (await vault()).listBands()
export const saveBand = async (band: Band) => (await vault()).saveBand(band)
export const deleteBand = async (id: string) => (await vault()).deleteBand(id)
export const listSongs = async (): Promise<SongMeta[]> => (await vault()).listSongs()
export const getSong = async (id: string): Promise<StoredSong | null> => (await vault()).getSong(id)
export const saveSong = async (meta: SongMeta, gp: Uint8Array, opts?: { keepVersion?: boolean }) => (await vault()).saveSong(meta, gp, opts)
export const deleteSong = async (id: string) => (await vault()).deleteSong(id)
export const listVersions = async (id: string) => (await vault()).listVersions?.(id) ?? []
export const getVersion = async (id: string, stamp: number) => (await vault()).getVersion?.(id, stamp) ?? null
