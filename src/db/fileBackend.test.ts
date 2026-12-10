import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { FileBackend, MAX_VERSIONS, MemoryFs } from './fileBackend'
import { IndexedDbBackend } from './idbBackend'
import { metaFromGp, migrateFromIndexedDb } from './repo'
import type { SongMeta } from './types'
import { createSong, TUNINGS } from '../core/model/newSong'
import { exportGp7 } from '../core/io/gp'

const meta = (id: string, title = id, bandId: string | null = null): SongMeta => ({
  id, bandId, title, artist: '', tempo: 120, tags: [], notes: '', tracks: [], createdAt: 1, updatedAt: 1,
})
const bytes = (...n: number[]) => new Uint8Array(n)

describe('FileBackend', () => {
  it('stores songs as files and reloads them from a fresh instance', async () => {
    const fs = new MemoryFs()
    const a = new FileBackend(fs)
    await a.saveBand({ id: 'b1', name: 'Band' })
    await a.saveSong(meta('s1', 'Song', 'b1'), bytes(1, 2, 3))
    expect(fs.files.has('songs/s1.gp')).toBe(true)
    expect(fs.files.has('library.json')).toBe(true)

    const b = new FileBackend(fs)
    expect((await b.listSongs()).map((s) => s.title)).toEqual(['Song'])
    expect((await b.getSong('s1'))!.gp).toEqual(bytes(1, 2, 3))
    expect(await b.listBands()).toEqual([{ id: 'b1', name: 'Band' }])
  })

  it('keeps previous versions, newest first, and prunes beyond the limit', async () => {
    const fs = new MemoryFs()
    const v = new FileBackend(fs)
    for (let i = 0; i < MAX_VERSIONS + 3; i++) await v.saveSong(meta('s'), bytes(i))
    const versions = await v.listVersions('s')
    expect(versions.length).toBe(MAX_VERSIONS)
    expect(await v.getVersion('s', versions[0].stamp)).toEqual(bytes(MAX_VERSIONS + 1))
    expect((await v.getSong('s'))!.gp).toEqual(bytes(MAX_VERSIONS + 2))
  })

  it('editor autosaves: one version for the session, later saves overwrite', async () => {
    const v = new FileBackend(new MemoryFs())
    await v.saveSong(meta('s'), bytes(1)) // the song before editing
    await v.saveSong(meta('s'), bytes(2)) // first autosave keeps bytes(1) in history
    await v.saveSong(meta('s'), bytes(3), { keepVersion: false })
    await v.saveSong(meta('s'), bytes(4), { keepVersion: false })
    const versions = await v.listVersions('s')
    expect(versions.length).toBe(1)
    expect(await v.getVersion('s', versions[0].stamp)).toEqual(bytes(1))
    expect((await v.getSong('s'))!.gp).toEqual(bytes(4))
  })

  it('does not create a version when content is unchanged', async () => {
    const v = new FileBackend(new MemoryFs())
    await v.saveSong(meta('s'), bytes(7))
    await v.saveSong({ ...meta('s'), tags: ['x'] }, bytes(7))
    expect(await v.listVersions('s')).toEqual([])
  })

  it('delete keeps the last content as a version and unlinks band on band delete', async () => {
    const fs = new MemoryFs()
    const v = new FileBackend(fs)
    await v.saveBand({ id: 'b', name: 'B' })
    await v.saveSong(meta('s1', 's1', 'b'), bytes(1))
    await v.deleteBand('b')
    expect((await v.getSong('s1'))!.meta.bandId).toBeNull()
    await v.deleteSong('s1')
    expect(await v.getSong('s1')).toBeNull()
    expect((await v.listVersions('s1')).length).toBe(1)
  })

  it('a crash during a write leaves the previous library intact', async () => {
    const fs = new MemoryFs()
    const v = new FileBackend(fs)
    await v.saveSong(meta('s1', 'First'), bytes(1))
    fs.failNextRename = true
    await expect(v.saveSong(meta('s2', 'Second'), bytes(2))).rejects.toThrow('simulated crash')
    // Fresh start after the "crash": first song intact, no half-written file in use.
    const again = new FileBackend(fs)
    expect((await again.getSong('s1'))!.gp).toEqual(bytes(1))
    expect(await again.getSong('s2')).toBeNull()
  })

  it('falls back to library.json.bak when library.json is damaged', async () => {
    const fs = new MemoryFs()
    const v = new FileBackend(fs)
    await v.saveSong(meta('s1', 'One'), bytes(1))
    await v.saveSong(meta('s2', 'Two'), bytes(2))
    fs.files.set('library.json', new TextEncoder().encode('{ broken'))
    const again = new FileBackend(fs)
    expect((await again.listSongs()).map((s) => s.title)).toEqual(['One'])
  })

  it('recovers a song file that is missing from library.json', async () => {
    const fs = new MemoryFs()
    const gp = exportGp7(createSong('Lost Riff', 90, [{ name: 'Bass', instrument: 'bass', tuning: TUNINGS['Bass 4 Standard (E)'].notes }]))
    fs.files.set('songs/abc.gp', gp)
    const v = new FileBackend(fs, metaFromGp)
    const songs = await v.listSongs()
    expect(songs.map((s) => [s.id, s.title, s.tags])).toEqual([['abc', 'Lost Riff', ['recovered']]])
    expect(fs.files.has('library.json')).toBe(true)
  })
})

describe('migration from browser storage', () => {
  it('copies bands and songs once', async () => {
    const idb = new IndexedDbBackend('migrate-test')
    await idb.saveBand({ id: 'b', name: 'Old Band' })
    await idb.saveSong(meta('s', 'Old Song', 'b'), bytes(9))
    const fs = new MemoryFs()
    const files = new FileBackend(fs)
    expect(await migrateFromIndexedDb(idb, files, fs)).toBe(1)
    expect((await files.getSong('s'))!.gp).toEqual(bytes(9))
    expect(await files.listBands()).toEqual([{ id: 'b', name: 'Old Band' }])
    // Second run does nothing, even if the user later deletes the song.
    await files.deleteSong('s')
    expect(await migrateFromIndexedDb(idb, files, fs)).toBe(0)
    expect(await files.getSong('s')).toBeNull()
  })
})
