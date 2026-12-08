import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { createSong, TUNINGS } from '../core/model/newSong'
import { exportGp7, loadScore, summarize } from '../core/io/gp'
import { IndexedDbBackend } from './idbBackend'
import { _useBackend, deleteBand, getSong, listSongs, newId, saveBand, saveSong, type SongMeta } from './repo'

describe('library repository (browser backend)', () => {
  it('saves, lists and reloads a song, and unlinks it when its band is deleted', async () => {
    _useBackend(new IndexedDbBackend('repo-test'))
    const band = { id: newId(), name: 'The Testers' }
    await saveBand(band)
    const score = createSong('Stored', 110, [
      { name: 'Bass', instrument: 'bass', tuning: TUNINGS['Bass 4 Standard (E)'].notes },
    ])
    const s = summarize(score)
    const meta: SongMeta = {
      id: newId(), bandId: band.id, title: s.title, artist: '', tempo: s.tempo,
      tags: ['verse'], notes: '', tracks: s.tracks, createdAt: 1, updatedAt: 1,
    }
    await saveSong(meta, exportGp7(score))

    expect((await listSongs()).map((x) => x.title)).toContain('Stored')
    const loaded = await getSong(meta.id)
    expect(summarize(loadScore(loaded!.gp))).toEqual(s)

    await deleteBand(band.id)
    expect((await getSong(meta.id))!.meta.bandId).toBeNull()
  })
})
