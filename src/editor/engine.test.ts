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
