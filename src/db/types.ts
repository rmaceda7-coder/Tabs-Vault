import type { ScoreSummary } from '../core/io/gp'

export interface Band {
  id: string
  name: string
}

export interface SongMeta {
  id: string
  bandId: string | null
  title: string
  artist: string
  tempo: number
  tags: string[]
  notes: string
  tracks: ScoreSummary['tracks']
  createdAt: number
  updatedAt: number
}

export interface StoredSong {
  meta: SongMeta
  gp: Uint8Array
}

/** A place where the library lives: browser IndexedDB, or files on disk in the native app. */
export interface VaultBackend {
  readonly kind: 'indexeddb' | 'files'
  listBands(): Promise<Band[]>
  saveBand(band: Band): Promise<void>
  /** Deletes a band; its songs are kept and become "No band". */
  deleteBand(id: string): Promise<void>
  listSongs(): Promise<SongMeta[]>
  getSong(id: string): Promise<StoredSong | null>
  /** `keepVersion: false` overwrites without adding a history version (editor autosaves after the first). */
  saveSong(meta: SongMeta, gp: Uint8Array, opts?: { keepVersion?: boolean }): Promise<void>
  deleteSong(id: string): Promise<void>
  /** Previous versions of a song, newest first (file backend only). */
  listVersions?(id: string): Promise<{ stamp: number }[]>
  getVersion?(id: string, stamp: number): Promise<Uint8Array | null>
}

export const byTitle = (a: SongMeta, b: SongMeta) => a.title.localeCompare(b.title)
export const byName = (a: Band, b: Band) => a.name.localeCompare(b.name)
