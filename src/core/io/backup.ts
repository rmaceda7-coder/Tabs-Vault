import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { Band, SongMeta, StoredSong } from '../../db/types'

/**
 * .tabsvault files: a zip containing
 *   manifest.json        { format, version, createdAt, bands, songs: SongMeta[] }
 *   songs/<id>.gp        one Guitar Pro 7 file per song
 * Used for full backups and for sharing a band's songs with teammates.
 */

export const BACKUP_EXTENSION = 'tabsvault'

interface Manifest {
  format: 'tabsvault-backup'
  version: 1
  createdAt: string
  bands: Band[]
  songs: SongMeta[]
}

export interface BackupContents {
  createdAt: string
  bands: Band[]
  songs: StoredSong[]
}

/**
 * @param fullBackup true keeps every band (even empty ones); false (sharing a
 *   selection) keeps only the bands the exported songs belong to.
 */
export function createBackup(bands: Band[], songs: StoredSong[], fullBackup: boolean, now = new Date()): Uint8Array {
  const usedBandIds = new Set(songs.map((s) => s.meta.bandId).filter(Boolean))
  const manifest: Manifest = {
    format: 'tabsvault-backup',
    version: 1,
    createdAt: now.toISOString(),
    bands: fullBackup ? bands : bands.filter((b) => usedBandIds.has(b.id)),
    songs: songs.map((s) => s.meta),
  }
  const files: Record<string, Uint8Array> = { 'manifest.json': strToU8(JSON.stringify(manifest, null, 1)) }
  for (const s of songs) files[`songs/${s.meta.id}.gp`] = s.gp
  // GP files are already zip-compressed internally; store them as-is.
  return zipSync(files, { level: 0 })
}

export class BackupError extends Error {}

/** True if the bytes are a TabsVault backup (zip with our manifest), regardless of file name. */
export function looksLikeBackup(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false // "PK" zip signature
  try {
    return 'manifest.json' in unzipSync(bytes, { filter: (f) => f.name === 'manifest.json' })
  } catch {
    return false
  }
}

export function readBackup(bytes: Uint8Array): BackupContents {
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(bytes)
  } catch {
    throw new BackupError('This file is not a TabsVault backup (not a zip archive).')
  }
  const raw = entries['manifest.json']
  if (!raw) throw new BackupError('This file is not a TabsVault backup (manifest.json missing).')
  let manifest: Manifest
  try {
    manifest = JSON.parse(strFromU8(raw))
  } catch {
    throw new BackupError('The backup manifest is damaged.')
  }
  if (manifest.format !== 'tabsvault-backup') throw new BackupError('This file is not a TabsVault backup.')
  if (manifest.version > 1) throw new BackupError('This backup was made by a newer TabsVault. Please update the app.')

  const songs: StoredSong[] = []
  for (const meta of manifest.songs ?? []) {
    const gp = entries[`songs/${meta.id}.gp`]
    if (gp) songs.push({ meta, gp })
  }
  return { createdAt: manifest.createdAt, bands: manifest.bands ?? [], songs }
}

export type DuplicateStrategy = 'skip' | 'replace' | 'keepBoth'

export interface ImportTarget {
  listBands(): Promise<Band[]>
  saveBand(band: Band): Promise<void>
  listSongs(): Promise<SongMeta[]>
  saveSong(meta: SongMeta, gp: Uint8Array): Promise<void>
}

export interface ImportResult {
  added: number
  replaced: number
  skipped: number
  bandsAdded: number
}

/** Songs in the backup that already exist in the library (same id). */
export async function countDuplicates(contents: BackupContents, target: ImportTarget): Promise<number> {
  const ids = new Set((await target.listSongs()).map((s) => s.id))
  return contents.songs.filter((s) => ids.has(s.meta.id)).length
}

export async function importBackup(
  contents: BackupContents,
  target: ImportTarget,
  strategy: DuplicateStrategy,
  newId: () => string,
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, replaced: 0, skipped: 0, bandsAdded: 0 }

  // Bands: same id, or same name (case-insensitive), map onto the existing band.
  const local = await target.listBands()
  const bandMap = new Map<string, string>()
  for (const b of contents.bands) {
    const match = local.find((l) => l.id === b.id) ?? local.find((l) => l.name.trim().toLowerCase() === b.name.trim().toLowerCase())
    if (match) {
      bandMap.set(b.id, match.id)
    } else {
      await target.saveBand(b)
      local.push(b)
      bandMap.set(b.id, b.id)
      result.bandsAdded++
    }
  }

  const existing = new Map((await target.listSongs()).map((s) => [s.id, s]))
  for (const { meta, gp } of contents.songs) {
    const bandId = meta.bandId ? bandMap.get(meta.bandId) ?? null : null
    const incoming: SongMeta = { ...meta, bandId }
    if (!existing.has(meta.id)) {
      await target.saveSong(incoming, gp)
      result.added++
    } else if (strategy === 'replace') {
      await target.saveSong({ ...incoming, updatedAt: Date.now() }, gp)
      result.replaced++
    } else if (strategy === 'keepBoth') {
      await target.saveSong({ ...incoming, id: newId(), title: `${meta.title} (imported)`, updatedAt: Date.now() }, gp)
      result.added++
    } else {
      result.skipped++
    }
  }
  return result
}
