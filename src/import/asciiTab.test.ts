import { describe, expect, it } from 'vitest'
import { guessTuning, looksLikeTextTab, parseAsciiTab, readHeading, readTabLine } from './asciiTab'
import { tabSongToScore } from './toScore'
import type { TabSong } from './tabSong'

/** "string:fret" per beat ("3:4", chords "1:3+2:5"), techniques as "3:4h" */
const seq = (song: TabSong) =>
  song.tracks[0].bars.flatMap((b) => b.beats.map((beat) =>
    beat.notes.length === 0 ? 'r' : beat.notes.map((n) => `${n.string}:${n.fret}${(n.techniques ?? []).map((t) => TECH[t]).join('')}`).join('+')))
const TECH: Record<string, string> = { hammer: 'h', slide: '/', bend: 'b', vibrato: '~', dead: 'x', ghost: 'g', palmMute: 'm', letRing: 'l', harmonic: '*' }

// The creator's tabs (.test-audio/basstabs*.txt), D-standard bass, highest string on top.
const RIFF1 = `F  ------------------------------

C  ---------5-------------------------

G ----4--5----5--0--1(x6)--4--0------

D ------------------------------------
`
const RIFF1_X4 = RIFF1.replace('--4--0------', '--4--0------   X4')

const RIFF2 = `F  -----------9----7----------------------------------------9----7----------------------------------------

C  -----9--------------10---9---7---9---10------------9--------------10---9---7---9---10-----------------

G --7-------------------------------------------7----------------------------------------------------------

D -----------------------------------------------------------------------------------------------------


F  ----------------------------------------------------------------------------------------------

C  ----------9-----7-------------------------------------------9-----7-------------------

G ------9---------------10----9----7-----9---10-----------9---------------10----9----7----9-----10~~~~---

D --7-------------------------------------------------7-----------------------------------------------

first attenmpt ~130bpm`

const RIFFS = `RIFF 1 x2
F  ----------------5------------2(x8)----------------5------------------------------------------

C  -3---2(x12)--3-----3--1(8)----------3---2(x12)--3----3--1(x8)----------------------------------

G ----------------------------------------------------------------0--0--0--0--0--0-----------------

D -------------------------------------------------------------------------------------------------

RIFF 2 x2
F  -----------7-----------------------5--------------------------7------------------------5----

C  --8--7--5----8--7--8--7--5--7--8---------------------8--7--5------8--7--8--7--5--7--8----

G --------------------------------------6(x9)~~~~~10(x9)------------------------------------6(x9)~~~~~0(x9)-

D ---------------------------------------------------------------------------------------------------------
`

describe('readTabLine', () => {
  it('reads labels with and without a bar', () => {
    expect(readTabLine('e|--3--5--|')).toMatchObject({ label: 'e', body: '--3--5--|' })
    expect(readTabLine('F  -----9----')).toMatchObject({ label: 'F', body: '-----9----' })
    expect(readTabLine('G ----4--5')).toMatchObject({ label: 'G', bodyStart: 2 })
    expect(readTabLine('Bb|--0--')).toMatchObject({ label: 'Bb' })
    expect(readTabLine('|--3--|')).toMatchObject({ label: undefined, body: '--3--|' })
  })
  it('reads a repeat after the line', () => {
    expect(readTabLine('G ----4--0------   X4')).toMatchObject({ repeat: 4, body: '----4--0------' })
    expect(readTabLine('e|--3--|x2')?.repeat).toBe(2)
  })
  it('ignores prose and short lines', () => {
    expect(readTabLine('first attenmpt ~130bpm')).toBeNull()
    expect(readTabLine('RIFF 1 x2')).toBeNull()
    expect(readTabLine('--- the end ---')).toBeNull()
    expect(readTabLine('')).toBeNull()
  })
})

describe('looksLikeTextTab', () => {
  const enc = (s: string) => new TextEncoder().encode(s)
  it('tells text tabs from other files by content', () => {
    expect(looksLikeTextTab(enc(RIFF1))).toBe(true)
    expect(looksLikeTextTab(enc('<?xml version="1.0"?><score-partwise/>'))).toBe(false)
    expect(looksLikeTextTab(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toBe(false)
    expect(looksLikeTextTab(enc('shopping list: milk, eggs'))).toBe(false)
  })
})

describe('readHeading', () => {
  it('reads names and repeats', () => {
    expect(readHeading('RIFF 1 x2')).toEqual({ name: 'RIFF 1', repeat: 2 })
    expect(readHeading('RIFF 4')).toEqual({ name: 'RIFF 4', repeat: 1 })
    expect(readHeading('[Chorus] (x3)')).toEqual({ name: 'Chorus', repeat: 3 })
    expect(readHeading('Verse 2x')).toEqual({ name: 'Verse', repeat: 2 })
    expect(readHeading('Intro:')).toEqual({ name: 'Intro', repeat: 1 })
  })
})

describe('guessTuning', () => {
  it('recognises the creator’s D standard bass and standard guitar', () => {
    expect(guessTuning(['F', 'C', 'G', 'D'])).toEqual({ name: 'Bass 4 D Standard (D G C F)', notes: ['F2', 'C2', 'G1', 'D1'] })
    expect(guessTuning(['e', 'B', 'G', 'D', 'A', 'E'])?.name).toBe('Guitar Standard (E)')
    expect(guessTuning(['G', 'D', 'A', 'E'])?.name).toBe('Bass 4 Standard (E)')
  })
  it('builds an unknown tuning upwards', () => {
    expect(guessTuning(['D', 'A', 'G', 'D', 'A', 'D'])).toEqual({ name: '', notes: ['D4', 'A3', 'G3', 'D3', 'A2', 'D2'] })
  })
})

describe('parseAsciiTab: the creator’s tabs', () => {
  it('riff 1: line offsets, repeat count, tuning', () => {
    const s = parseAsciiTab(RIFF1)
    const t = s.tracks[0]
    expect(t.strings).toBe(4)
    expect(t.labels).toEqual(['F', 'C', 'G', 'D'])
    expect(t.tuning).toEqual(['F2', 'C2', 'G1', 'D1'])
    // G4 G5 C5 G5 G0 G1 x6 G4 G0 (B1 C2 F2 C2 G1 G#1 x6 B1 G1)
    expect(seq(s)).toEqual(['3:4', '3:5', '2:5', '3:5', '3:0', ...Array(6).fill('3:1'), '3:4', '3:0'])
    expect(t.bars).toHaveLength(1)
    expect(t.bars[0].measured).toBe(false)
  })

  it('riff 1 X4: written out four times, each on its own run', () => {
    const s = parseAsciiTab(RIFF1_X4)
    expect(s.tracks[0].bars).toHaveLength(4)
    expect(seq(s)).toHaveLength(52)
  })

  it('riff 2: two systems flow on; trailing tildes are vibrato; text kept as notes', () => {
    const s = parseAsciiTab(RIFF2)
    const one = ['3:7', '2:9', '1:9', '1:7', '2:10', '2:9', '2:7', '2:9', '2:10']
    const two = ['4:7', '3:9', '2:9', '2:7', '3:10', '3:9', '3:7', '3:9', '3:10']
    expect(seq(s)).toEqual([...one, ...one, ...two, ...two.slice(0, -1), '3:10~'])
    expect(s.tracks[0].bars).toHaveLength(1)
    expect(s.notes).toEqual(['first attenmpt ~130bpm'])
  })

  it('riffs with headings: sections, x2, (x12)/(8) counts, tildes into a fret are slides', () => {
    const s = parseAsciiTab(RIFFS)
    const bars = s.tracks[0].bars
    expect(bars.map((b) => b.section)).toEqual(['RIFF 1', undefined, 'RIFF 2', undefined])
    const r1 = seq({ ...s, tracks: [{ ...s.tracks[0], bars: [bars[0]] }] })
    expect(r1.slice(0, 16)).toEqual(['2:3', ...Array(12).fill('2:2'), '2:3', '1:5', '2:3'])
    expect(r1.filter((x) => x === '2:1')).toHaveLength(16) // 1(8) + 1(x8)
    expect(r1.filter((x) => x === '1:2')).toHaveLength(8)
    expect(r1.slice(-6)).toEqual(Array(6).fill('3:0'))
    expect(seq({ ...s, tracks: [{ ...s.tracks[0], bars: [bars[1]] }] })).toEqual(r1)
    const r2 = seq({ ...s, tracks: [{ ...s.tracks[0], bars: [bars[2]] }] })
    // the 9th G6 slides into the G10 run; only the last copy of a run carries the slide
    const g6 = r2.indexOf('3:6')
    expect(r2.slice(g6, g6 + 10)).toEqual([...Array(8).fill('3:6'), '3:6/', '3:10'])
    expect(r2.filter((x) => x.startsWith('3:10'))).toHaveLength(9)
    expect(r2.filter((x) => x === '3:0')).toHaveLength(9)
  })
})

describe('parseAsciiTab: standard tabs', () => {
  const GUITAR = `Intro
e|-----------------|-----------------|
B|-----------------|-----------------|
G|-----------------|-----------------|
D|-----2-----------|-------5h7-------|
A|--2--2--5--3--0--|--0--3-----5/7---|
E|--0--0-----------|-----------------|

e|---------|
B|---3-----|
G|---2--x--|
D|---0--x--|
A|---------|
E|---------|`

  it('bars, chords, hammer-on, slide, dead notes, systems split by a blank line', () => {
    const s = parseAsciiTab(GUITAR)
    const t = s.tracks[0]
    expect(t.strings).toBe(6)
    expect(t.tuning).toEqual(['E4', 'B3', 'G3', 'D3', 'A2', 'E2'])
    expect(t.bars.map((b) => b.beats.length)).toEqual([5, 6, 2])
    expect(t.bars.every((b) => b.measured)).toBe(true)
    expect(t.bars[0].section).toBe('Intro')
    expect(seq(s)).toEqual([
      '5:2+6:0', '4:2+5:2+6:0', '5:5', '5:3', '5:0',
      '5:0', '5:3', '4:5h', '4:7', '5:5/', '5:7',
      '2:3+3:2+4:0', '3:0x+4:0x',
    ])
  })

  it('palm-mute line, ghost note, harmonic, bend with release', () => {
    const s = parseAsciiTab(`PM------------
E|--0--0--(3)--<12>--7b9r7--|`)
    expect(s.tracks[0].strings).toBe(1)
    // the PM line ends over the ghost note
    expect(seq(s)).toEqual(['1:0m', '1:0m', '1:3gm', '1:12*', '1:7b'])
  })

  it('repeated name lower down stays one system (D A D G A D, E…E)', () => {
    const dadgad = ['D', 'A', 'G', 'D', 'A', 'D'].map((l) => `${l}|--0--|`).join('\n')
    expect(parseAsciiTab(dadgad).tracks[0].strings).toBe(6)
    const upper = ['E', 'B', 'G', 'D', 'A', 'E'].map((l) => `${l}|--0--|`).join('\n')
    expect(parseAsciiTab(upper + '\n' + upper).tracks[0]).toMatchObject({ strings: 6 })
    expect(parseAsciiTab(upper + '\n' + upper).tracks[0].bars).toHaveLength(2)
  })

  it('no tab at all gives a warning and no tracks', () => {
    const s = parseAsciiTab('just some words\nand more')
    expect(s.tracks).toHaveLength(0)
    expect(s.warnings[0]).toMatch(/No tab lines/)
  })
})

describe('tabSongToScore', () => {
  const opts = { title: 'Riff', tempo: 128, timeSignature: [4, 4] as [number, 4], defaultValue: 8 as const }

  it('riff 1 X4 in 8ths: each pass starts a bar, rests fill the end', () => {
    const s = parseAsciiTab(RIFF1_X4)
    const r = tabSongToScore(s, opts)
    // 13 eighths = 2 bars per pass (8 + 5 + 3 rest)
    expect(r.bars).toBe(8)
    expect(r.notes).toBe(52)
    const st = r.score.tracks[0].staves[0]
    expect(st.tuning).toEqual([41, 36, 31, 26]) // F2 C2 G1 D1
    const first = st.bars[0].voices[0].beats
    expect(first.map((b) => `${b.notes[0]?.string}:${b.notes[0]?.fret}`)).toEqual(['2:4', '2:5', '3:5', '2:5', '2:0', '2:1', '2:1', '2:1'])
    expect(st.bars[1].voices[0].beats.filter((b) => b.isRest)).toHaveLength(2) // 3 eighths of rest = r.4 r.8
    expect(st.bars[2].voices[0].beats[0].notes[0].fret).toBe(4)
  })

  it('measured bars fit their notes; sections and techniques reach the score', () => {
    const s = parseAsciiTab(`Verse
e|--3h5--7/9--|--0~----|
B|------------|--------|`)
    const r = tabSongToScore(s, opts)
    const bars = r.score.tracks[0].staves[0].bars
    expect(r.score.masterBars[0].section?.text).toBe('Verse')
    // 4 notes in a 4/4 bar → quarters; one note → whole
    expect(bars[0].voices[0].beats.map((b) => b.duration)).toEqual([4, 4, 4, 4])
    expect(bars[1].voices[0].beats.map((b) => b.duration)).toEqual([1])
    const n = bars[0].voices[0].beats.map((b) => b.notes[0])
    expect(n[0].isHammerPullOrigin).toBe(true)
    expect(n[2].slideOutType).not.toBe(0)
    expect(bars[1].voices[0].beats[0].notes[0].vibrato).not.toBe(0)
  })

  it('the creator’s riff headings become sections in the score', () => {
    const r = tabSongToScore(parseAsciiTab(RIFFS), { ...opts, defaultValue: 16 })
    const names = r.score.masterBars.map((m) => m.section?.text).filter(Boolean)
    expect(names).toEqual(['RIFF 1', 'RIFF 2'])
    expect(r.warnings).toEqual([])
  })
})
