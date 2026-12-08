import { describe, expect, it } from 'vitest'
import { createSong, TUNINGS } from '../model/newSong'
import { exportGp7, loadScore, summarize } from './gp'

describe('song creation and GP7 round trip', () => {
  const tracks = [
    { name: 'Guitar', instrument: 'guitar' as const, tuning: TUNINGS['Guitar Standard (E)'].notes },
    { name: 'Bass', instrument: 'bass' as const, tuning: TUNINGS['Bass 5 (B)'].notes },
  ]

  it('creates an empty song with guitar and bass tracks', () => {
    const s = summarize(createSong('My "Riff"', 98, tracks, 4))
    expect(s.title).toBe('My "Riff"')
    expect(s.tempo).toBe(98)
    expect(s.tracks.map((t) => [t.instrument, t.strings])).toEqual([['guitar', 6], ['bass', 5]])
    expect(s.tracks[1].tuning).toEqual(['G2', 'D2', 'A1', 'E1', 'B0'])
  })

  it('survives export to .gp and re-import', () => {
    const score = createSong('Round Trip', 120, tracks, 3)
    const again = loadScore(exportGp7(score))
    expect(summarize(again)).toEqual(summarize(score))
    expect(again.masterBars.length).toBe(3)
  })
})

describe('demo song', () => {
  it('parses into 8 bars of guitar and bass with notes', async () => {
    const { createDemoSong } = await import('../model/demo')
    const score = createDemoSong()
    expect(score.masterBars.length).toBe(8)
    expect(score.tracks.length).toBe(2)
    const notes = score.tracks[0].staves[0].bars[0].voices[0].beats.flatMap((b) => b.notes)
    expect(notes.map((n) => [n.fret, n.string])).toEqual([[0, 1], [0, 1], [3, 1], [0, 1], [5, 1], [0, 1], [3, 1], [2, 1]])
  })
})

describe('bass clef', () => {
  it('uses bass clef for bass tracks', async () => {
    const { createDemoSong } = await import('../model/demo')
    const s = createDemoSong()
    expect(s.tracks[1].staves[0].bars[0].clef).toBe(3) // Clef.F4
    const fresh = createSong('x', 100, [{ name: 'B', instrument: 'bass', tuning: TUNINGS['Bass 4 Standard (E)'].notes }])
    expect(fresh.tracks[0].staves[0].bars[0].clef).toBe(3)
  })
})
