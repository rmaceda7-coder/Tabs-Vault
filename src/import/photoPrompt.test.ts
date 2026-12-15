import { describe, expect, it } from 'vitest'
import { PHOTO_SCHEMA, PHOTO_SYSTEM, parsePhotoReading, readingNotes } from './photoPrompt'
import { parseAsciiTab } from './asciiTab'
import { tabSongToScore } from './toScore'

/** A reply written exactly the way PHOTO_SYSTEM asks (labels + "|", headings, X4, (x6), PM, chords). */
const REPLY = {
  readable: true,
  title: 'Riff One',
  artist: '',
  tempo: 128,
  timeSignature: '4/4',
  instrument: 'bass',
  tabText: [
    'RIFF 1',
    'F|------------------------------------|',
    'C|---------5--------------------------|',
    'G|----4--5----5--0--1(x6)--4--0-------|   X2',
    'D|------------------------------------|',
    '',
    'RIFF 2 x2',
    'PM-----------',
    'F|-----------9--7------|',
    'C|-----9--------------|',
    'G|--7-----------------|',
    'D|--------------------|',
  ].join('\n'),
  chords: [{ name: 'D5', frets: 'x57xxx', fingers: 'x13xxx' }],
  notes: ['Play riff 2 softer'],
  uncertain: ['system 2, C string, 2nd note: 9 or 8'],
}

describe('photo prompt and schema', () => {
  it('schema: every object lists all its properties as required and allows no others (structured outputs)', () => {
    const check = (node: Record<string, unknown>) => {
      if (node.type === 'object') {
        expect(node.additionalProperties).toBe(false)
        expect([...(node.required as string[])].sort()).toEqual(Object.keys(node.properties as object).sort())
        for (const p of Object.values(node.properties as Record<string, Record<string, unknown>>)) check(p)
      }
      if (node.type === 'array') check(node.items as Record<string, unknown>)
    }
    check(PHOTO_SCHEMA as unknown as Record<string, unknown>)
  })

  it('the prompt describes every field of the schema', () => {
    for (const k of Object.keys(PHOTO_SCHEMA.properties)) expect(PHOTO_SYSTEM).toContain(k)
  })

  it('a reply in the prompt’s format parses into the right notes', () => {
    const r = parsePhotoReading(JSON.stringify(REPLY))
    const song = parseAsciiTab(r.tabText)
    const t = song.tracks[0]
    expect(t.labels).toEqual(['F', 'C', 'G', 'D'])
    expect(t.tuning).toEqual(['F2', 'C2', 'G1', 'D1'])
    // RIFF 1 written out twice (X2), RIFF 2 twice (x2)
    expect(t.bars.map((b) => b.section)).toEqual(['RIFF 1', undefined, 'RIFF 2', undefined])
    const seq = (i: number) => t.bars[i].beats.map((b) => b.notes.map((n) => `${n.string}:${n.fret}`).join('+'))
    expect(seq(0)).toEqual(['3:4', '3:5', '2:5', '3:5', '3:0', ...Array(6).fill('3:1'), '3:4', '3:0'])
    expect(seq(1)).toEqual(seq(0))
    expect(seq(2)).toEqual(['3:7', '2:9', '1:9', '1:7'])
    // the PM line covers the first notes of riff 2
    expect(t.bars[2].beats[0].notes[0].techniques).toContain('palmMute')
    const score = tabSongToScore(song, { title: r.title, tempo: r.tempo, timeSignature: [4, 4], defaultValue: 8 })
    expect(score.notes).toBe(13 * 2 + 4 * 2)
  })

  it('cleans up odd answers instead of crashing', () => {
    const r = parsePhotoReading(JSON.stringify({ readable: true, tempo: 9999, timeSignature: 'fast', instrument: 'banjo', tabText: 'e|--3--|\r\n', chords: [{ name: 'C' }], notes: ['ok', 5] }))
    expect(r).toMatchObject({ tempo: 0, timeSignature: '', instrument: 'unknown', tabText: 'e|--3--|\n', notes: ['ok'], uncertain: [], title: '' })
    expect(r.chords).toEqual([{ name: 'C', frets: '', fingers: '' }])
    expect(() => parsePhotoReading('not json')).toThrow()
  })

  it('chords and sheet notes go to the song notes', () => {
    expect(readingNotes(parsePhotoReading(JSON.stringify(REPLY)))).toEqual(['Chords: D5 x57xxx (fingers x13xxx)', 'Play riff 2 softer'])
  })
})
