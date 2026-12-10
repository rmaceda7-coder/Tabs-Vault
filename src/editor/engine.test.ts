import { describe, expect, it } from 'vitest'
import * as alphaTab from '@coderline/alphatab'
import { createSong, TUNINGS } from '../core/model/newSong'
import { exportGp7, loadScore } from '../core/io/gp'
import { TabEditor, barStatus, beatTicks, invalidBars } from './engine'

const D = alphaTab.model.Duration

function bassSong(bars = 2) {
  return createSong('Test', 120, [{ name: 'Bass', instrument: 'bass', tuning: TUNINGS['Bass 4 D Standard (D G C F)'].notes }], bars)
}

/** Beats of a bar as text: "fret@string/duration", "r/duration", with "." for dots and "t" for triplets. */
function bar(score: alphaTab.model.Score, i: number, track = 0) {
  return score.tracks[track].staves[0].bars[i].voices[0].beats.map((b) => {
    const head = b.notes.length ? b.notes.map((n) => `${n.fret}@${n.string}`).join('+') : 'r'
    return `${head}/${b.duration}${b.dots ? '.' : ''}${b.tupletNumerator === 3 ? 't' : ''}`
  }).join(' ')
}

/** Saved and reopened: what the user gets back after saving. */
const reopen = (s: alphaTab.model.Score) => loadScore(exportGp7(s))

describe('TabEditor', () => {
  it('starts on the first beat, lowest string at the bottom: cursor on the top (highest) string', () => {
    const e = new TabEditor(bassSong())
    expect(e.cursor).toEqual({ track: 0, bar: 0, beat: 0, string: 4 })
    expect(e.stringCount()).toBe(4)
  })

  it('types a riff: frets, durations, moving right adds beats and bars', () => {
    const e = new TabEditor(bassSong(1))
    e.moveTo({ string: 3 }) // C string (1 = D, the lowest)
    e.setDuration(D.Quarter)
    e.setFret(7)
    for (const f of [9, 7, 5]) { e.moveRight(); e.setFret(f) }
    expect(bar(e.score, 0)).toBe('7@3/4 9@3/4 7@3/4 5@3/4')
    expect(e.barStatus()).toBe('ok')
    e.moveRight() // bar full, last bar: a new bar is added
    expect(e.score.masterBars.length).toBe(2)
    expect(e.cursor.bar).toBe(1)
    e.setFret(0)
    // saved and reopened
    const back = reopen(e.score)
    expect(bar(back, 0)).toBe('7@3/4 9@3/4 7@3/4 5@3/4')
    expect(back.tracks[0].staves[0].bars[1].voices[0].beats[0].notes[0].realValue).toBe(36) // open C2
  })

  it('a fret replaces the note on that string; other strings make a chord', () => {
    const e = new TabEditor(bassSong(1))
    e.moveTo({ string: 1 })
    e.setFret(5)
    e.setFret(7)
    e.moveTo({ string: 2 })
    e.setFret(7)
    expect(bar(e.score, 0).split(' ')[0]).toBe('7@1+7@2/4')
    e.moveTo({ string: 1 })
    e.clearNote()
    expect(bar(e.score, 0).split(' ')[0]).toBe('7@2/4')
  })

  it('rejects frets outside 0–24', () => {
    const e = new TabEditor(bassSong(1))
    e.setFret(25)
    e.setFret(-1)
    expect(e.canUndo).toBe(false)
  })

  it('durations step, dot and triplet change the bar length', () => {
    const e = new TabEditor(bassSong(1))
    e.setFret(3)
    e.stepDuration(-1) // quarter -> eighth
    expect(e.beat.duration).toBe(D.Eighth)
    e.stepDuration(1)
    e.stepDuration(1) // -> half
    expect(e.beat.duration).toBe(D.Half)
    e.toggleDot()
    expect(beatTicks(e.beat)).toBe(2880)
    e.toggleDot()
    e.setDuration(D.Eighth)
    e.toggleTriplet()
    expect(beatTicks(e.beat)).toBe(320)
    expect(bar(reopen(e.score), 0).split(' ')[0]).toBe('3@4/8t')
  })

  it('validates bar length: under, ok, over', () => {
    const e = new TabEditor(bassSong(1))
    expect(e.barStatus()).toBe('ok') // new songs are full bars of rests
    e.setDuration(D.Half)
    expect(e.barStatus()).toBe('over') // 4 quarters became half + 3 quarters
    e.moveTo({ beat: 1 })
    e.deleteBeat()
    expect(e.barStatus()).toBe('ok')
    e.deleteBeat()
    expect(e.barStatus()).toBe('under')
    expect(invalidBars(e.score, 0)).toEqual([{ bar: 0, status: 'under' }])
  })

  it('insert and delete beats; an emptied bar is refilled with rests', () => {
    const e = new TabEditor(bassSong(1))
    e.setFret(1)
    e.insertBeat(true)
    expect(e.cursor.beat).toBe(1)
    expect(bar(e.score, 0)).toBe('1@4/4 r/4 r/4 r/4 r/4')
    e.insertBeat(false)
    expect(e.cursor.beat).toBe(1)
    for (let i = 0; i < 6; i++) e.deleteBeat()
    expect(bar(e.score, 0)).toBe('r/4 r/4 r/4 r/4')
  })

  it('insert and delete bars in every track', () => {
    const s = createSong('Two', 100, [
      { name: 'Gtr', instrument: 'guitar', tuning: TUNINGS['Guitar Standard (E)'].notes },
      { name: 'Bass', instrument: 'bass', tuning: TUNINGS['Bass 4 Standard (E)'].notes },
    ], 2)
    const e = new TabEditor(s)
    e.setFret(3)
    e.insertBar(false)
    expect(e.score.masterBars.length).toBe(3)
    expect(e.score.tracks.every((t) => t.staves[0].bars.length === 3)).toBe(true)
    expect(bar(e.score, 1)).toBe('3@6/4 r/4 r/4 r/4')
    e.deleteBar()
    expect(bar(e.score, 0)).toBe('3@6/4 r/4 r/4 r/4')
    const back = reopen(e.score)
    expect(back.masterBars.length).toBe(2)
    expect(back.tracks[1].staves[0].bars.length).toBe(2)
  })

  it('never deletes the last bar', () => {
    const e = new TabEditor(bassSong(1))
    e.deleteBar()
    expect(e.score.masterBars.length).toBe(1)
  })

  it('copy and paste a bar', () => {
    const e = new TabEditor(bassSong(2))
    e.setDuration(D.Half)
    e.setFret(5)
    e.moveRight()
    e.setDuration(D.Half)
    e.toggleDot() // over-full on purpose: paste copies as is
    e.copyBar()
    e.moveBar(1)
    e.pasteBar()
    expect(bar(e.score, 1)).toBe(bar(e.score, 0))
  })

  it('time signature and tempo', () => {
    const e = new TabEditor(bassSong(3))
    e.moveBar(1)
    e.setTimeSignature(3, 4)
    expect(e.score.masterBars.map((m) => m.timeSignatureNumerator)).toEqual([4, 3, 3])
    expect(barStatus(e.score, 0, 1)).toBe('over')
    e.setTempo(90)
    e.moveBar(-1)
    e.setTempo(140)
    const back = reopen(e.score)
    expect(back.masterBars[1].timeSignatureNumerator).toBe(3)
    expect(back.masterBars[1].tempoAutomations[0].value).toBe(90)
    expect(back.tempo).toBe(140)
  })

  it('undo and redo every step, including cursor position', () => {
    const e = new TabEditor(bassSong(1))
    e.setFret(2)
    e.moveRight()
    e.setFret(4)
    const done = bar(e.score, 0)
    e.undo()
    expect(bar(e.score, 0)).toBe('2@4/4 r/4 r/4 r/4')
    expect(e.cursor.beat).toBe(1)
    e.undo()
    expect(bar(e.score, 0)).toBe('r/1') // the empty bar as it was stored
    expect(e.canUndo).toBe(false)
    e.redo()
    e.redo()
    expect(bar(e.score, 0)).toBe(done)
    e.undo()
    e.setFret(9) // a new edit clears redo
    expect(e.canRedo).toBe(false)
  })

  it('a two-digit fret is one undo step', () => {
    const e = new TabEditor(bassSong(1))
    e.setFret(9)
    e.setFret(1)
    e.setFret(12, { amend: true })
    expect(e.fret).toBe(12)
    e.undo()
    expect(e.fret).toBe(9)
  })

  it('reports changes to listeners; cursor moves do not count as edits', () => {
    const e = new TabEditor(bassSong(1))
    let calls = 0
    e.onChange(() => calls++)
    e.moveString(-1)
    expect(e.version).toBe(0)
    e.setFret(1)
    expect(e.version).toBe(1)
    expect(calls).toBe(2)
  })

  it('keeps what it does not edit (a transcription with tempo changes)', () => {
    const e = new TabEditor(bassSong(2))
    e.moveBar(1)
    e.setTempo(130)
    e.moveBar(-1)
    e.setFret(5)
    expect(reopen(e.score).masterBars[1].tempoAutomations[0].value).toBe(130)
  })
})

describe('TabEditor: techniques and tracks (Step 5)', () => {
  const noteAt = (s: alphaTab.model.Score, bar: number, beat: number, string: number, track = 0) =>
    s.tracks[track].staves[0].bars[bar].voices[0].beats[beat].notes.find((n) => n.string === string)!

  it('toggles every note technique, and they survive save and reopen', () => {
    const e = new TabEditor(bassSong(1))
    e.moveTo({ string: 2 })
    e.setFret(5)
    expect(e.techniqueBlocker('hammer')).toBe('type the next note on this string first')
    e.moveRight()
    e.setFret(7) // the note a hammer-on / slide goes to
    e.moveLeft()
    for (const t of ['hammer', 'slide', 'bend', 'vibrato', 'palmMute', 'dead', 'letRing', 'accent'] as const) {
      e.toggleTechnique(t)
      expect(e.hasTechnique(t)).toBe(true)
    }
    const back = reopen(e.score)
    const n = noteAt(back, 0, 0, 2)
    expect(n.isHammerPullOrigin).toBe(true)
    expect(n.slideOutType).toBe(alphaTab.model.SlideOutType.Legato)
    expect(n.bendPoints?.length).toBeGreaterThan(0)
    expect(n.vibrato).toBe(alphaTab.model.VibratoType.Slight)
    expect(n.isPalmMute && n.isDead && n.isLetRing).toBe(true)
    expect(n.accentuated).toBe(alphaTab.model.AccentuationType.Normal)
    e.toggleTechnique('bend')
    expect(e.hasTechnique('bend')).toBe(false)
  })

  it('needs a note for note techniques', () => {
    const e = new TabEditor(bassSong(1))
    e.toggleTechnique('vibrato')
    expect(e.canUndo).toBe(false)
  })

  it('slap and pop are on the beat and exclude each other', () => {
    const e = new TabEditor(bassSong(1))
    e.setFret(3)
    e.toggleTechnique('slap')
    expect(e.hasTechnique('slap')).toBe(true)
    e.toggleTechnique('pop')
    expect(e.hasTechnique('pop')).toBe(true)
    expect(e.hasTechnique('slap')).toBe(false)
    expect(reopen(e.score).tracks[0].staves[0].bars[0].voices[0].beats[0].pop).toBe(true)
  })

  it('a tie takes the previous note on that string, across a bar line', () => {
    const e = new TabEditor(bassSong(2))
    e.moveTo({ string: 1 })
    e.setFret(1) // splits the empty bar into 4 quarters
    e.moveTo({ beat: 3 })
    e.setFret(7) // last beat of bar 1
    e.moveBar(1)
    e.setFret(0)
    e.toggleTechnique('tie')
    expect(e.fret).toBe(7)
    expect(e.hasTechnique('tie')).toBe(true)
    expect(noteAt(reopen(e.score), 1, 0, 1).isTieDestination).toBe(true)
  })

  it('renames a track, retunes it (notes on missing strings go) and sets a capo', () => {
    const e = new TabEditor(bassSong(1))
    e.moveTo({ string: 4 })
    e.setFret(2)
    e.setTrackName('Bass (D std)')
    e.setTuning([45, 40, 35]) // 3 strings: the note on string 4 goes
    e.setCapo(2)
    const back = reopen(e.score)
    expect(back.tracks[0].name).toBe('Bass (D std)')
    expect(back.tracks[0].staves[0].tuning).toEqual([45, 40, 35])
    expect(back.tracks[0].staves[0].capo).toBe(2)
    expect(back.tracks[0].staves[0].bars[0].voices[0].beats[0].notes.length).toBe(0)
    expect(e.cursor.string).toBeLessThanOrEqual(3)
  })

  it('adds and removes tracks, with their own channels', () => {
    const e = new TabEditor(bassSong(2))
    e.addTrack({ name: 'Guitar', program: 27, tuning: TUNINGS['Guitar Standard (E)'].notes.map(noteMidi) })
    expect(e.score.tracks.length).toBe(2)
    expect(e.cursor.track).toBe(1)
    expect(e.stringCount()).toBe(6)
    e.setFret(3)
    const back = reopen(e.score)
    expect(back.tracks[1].staves[0].bars.length).toBe(2)
    const ch = back.tracks.map((t) => [t.playbackInfo.primaryChannel, t.playbackInfo.secondaryChannel])
    expect(new Set(ch.flat()).size).toBe(4)
    e.removeTrack()
    expect(e.score.tracks.length).toBe(1)
    e.removeTrack() // never the last one
    expect(e.score.tracks.length).toBe(1)
  })

  it('adds a transcription as a track, lining bars up and growing the song', () => {
    const song = new TabEditor(bassSong(2))
    const take = new TabEditor(bassSong(3))
    take.setFret(9)
    song.addTrackFrom(take.score, 0, 'Take 1')
    expect(song.score.tracks.map((t) => t.name)).toEqual(['Bass', 'Take 1'])
    expect(song.score.masterBars.length).toBe(3)
    expect(song.score.tracks.every((t) => t.staves[0].bars.length === 3)).toBe(true)
    const back = reopen(song.score)
    expect(back.tracks[1].staves[0].bars[0].voices[0].beats[0].notes[0].fret).toBe(9)
    expect(take.score.tracks.length).toBe(1) // the transcription itself is untouched
  })
})

describe('TabEditor: ids', () => {
  it('a track from another .gp file keeps its own notes after save and reopen (ids made unique)', () => {
    // both loaded from .gp files: both number bars/beats/notes from 0
    const songE = new TabEditor(bassSong(2))
    songE.setFret(3)
    const song = reopen(songE.score)
    const takeE = new TabEditor(bassSong(3))
    for (let i = 0; i < 4; i++) { takeE.setFret(5 + i); takeE.moveRight() }
    const take = reopen(takeE.score)
    const e = new TabEditor(song)
    e.addTrackFrom(take, 0, 'Take')
    const back = reopen(e.score)
    const notes = (t: number) => back.tracks[t].staves[0].bars.flatMap((b) => b.voices[0].beats.filter((x) => x.notes.length)).length
    expect(back.tracks.map((t) => t.staves[0].bars.every((b) => b.voices.length === 1))).toEqual([true, true])
    expect([notes(0), notes(1)]).toEqual([1, 4])
  })
})

function noteMidi(name: string) {
  const m = name.match(/^([A-G])(b|#)?(-?\d)$/)!
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1] as 'C']
  return base + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12
}
