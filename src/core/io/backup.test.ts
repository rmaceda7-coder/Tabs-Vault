import { describe, expect, it } from 'vitest'
import { BackupError, countDuplicates, createBackup, importBackup, readBackup } from './backup'
import { FileBackend, MemoryFs } from '../../db/fileBackend'
import type { SongMeta } from '../../db/types'

const meta = (id: string, title = id, bandId: string | null = null): SongMeta => ({
  id, bandId, title, artist: '', tempo: 120, tags: [], notes: '', tracks: [], createdAt: 1, updatedAt: 1,
})
let n = 0
const newId = () => `new-${++n}`

describe('.tabsvault backups', () => {
  it('round-trips bands and songs', () => {
    const bands = [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Empty Band' }]
    const songs = [{ meta: meta('s1', 'One', 'b1'), gp: new Uint8Array([1, 2]) }]
    const full = readBackup(createBackup(bands, songs, true))
    expect(full.bands).toEqual(bands)
    expect(full.songs).toEqual(songs)
    // Partial export keeps only the bands its songs use.
    expect(readBackup(createBackup(bands, songs, false)).bands).toEqual([bands[0]])
  })

  it('rejects files that are not backups', () => {
    expect(() => readBackup(new Uint8Array([1, 2, 3]))).toThrow(BackupError)
  })

  it('merges into a library with skip / replace / keepBoth for duplicates', async () => {
    const lib = new FileBackend(new MemoryFs())
    await lib.saveBand({ id: 'local-band', name: 'alpha' })
    await lib.saveSong(meta('s1', 'One (local)'), new Uint8Array([0]))

    const backup = readBackup(createBackup(
      [{ id: 'b1', name: 'Alpha' }, { id: 'b9', name: 'New Band' }],
      [
        { meta: meta('s1', 'One', 'b1'), gp: new Uint8Array([1]) },
        { meta: meta('s2', 'Two', 'b9'), gp: new Uint8Array([2]) },
      ],
      true,
    ))
    expect(await countDuplicates(backup, lib)).toBe(1)

    const skip = await importBackup(backup, lib, 'skip', newId)
    expect(skip).toEqual({ added: 1, replaced: 0, skipped: 1, bandsAdded: 1 })
    expect((await lib.getSong('s1'))!.gp).toEqual(new Uint8Array([0]))
    // Band "Alpha" matched the existing "alpha" by name.
    expect((await lib.getSong('s2'))!.meta.bandId).toBe('b9')

    const replace = await importBackup(backup, lib, 'replace', newId)
    expect(replace.replaced).toBe(2)
    expect((await lib.getSong('s1'))!.gp).toEqual(new Uint8Array([1]))
    expect((await lib.getSong('s1'))!.meta.bandId).toBe('local-band')

    const both = await importBackup(backup, lib, 'keepBoth', newId)
    expect(both.added).toBe(2)
    expect((await lib.listSongs()).filter((s) => s.title.endsWith('(imported)')).length).toBe(2)
  })
})

describe('file type detection', () => {
  it('tells backups apart from Guitar Pro files (both are zips) and other data', async () => {
    const { looksLikeBackup } = await import('./backup')
    const { exportGp7 } = await import('./gp')
    const { createDemoSong } = await import('../model/demo')
    expect(looksLikeBackup(createBackup([], [{ meta: meta('s'), gp: new Uint8Array([1]) }], true))).toBe(true)
    expect(looksLikeBackup(exportGp7(createDemoSong()))).toBe(false)
    expect(looksLikeBackup(new Uint8Array([1, 2, 3, 4, 5]))).toBe(false)
  })

  it('extracts a file name from paths and Android content URIs', async () => {
    const { fileNameFromPath } = await import('../../platform/files')
    expect(fileNameFromPath(String.raw`C:\Users\me\Music\riff.gp5`)).toBe('riff.gp5')
    expect(fileNameFromPath('content://com.android.providers.downloads.documents/document/raw%3A%2Fstorage%2Femulated%2F0%2FDownload%2FMy%20Band.tabsvault')).toBe('My Band.tabsvault')
  })
})
