import * as alphaTab from '@coderline/alphatab'
import { getTuning, noteNameToMidi } from '../core/model/tunings'
import { assignFrets } from './fretting'
import { cleanupNotes, quantize, type RawNote } from './notes'
import { songToTex } from './toTex'

export interface TabSettings {
  title: string
  /** tuning preset name (built-in or custom) */
  tuning: string
  monophonic: boolean
  bpm: number
  /** seconds into the audio where bar 1 starts */
  origin: number
  beatsPerBar: number
  beatValue: 2 | 4 | 8
  slotsPerBeat: 3 | 4
  /** drop notes quieter than this (0..1) */
  minAmplitude: number
  /** alphaTex key signature, e.g. 'C' */
  keySignature?: string
  /**
   * Tempo map: musical position (beats from bar 1) of a time in seconds. When given, notes
   * are placed by beats instead of by clock time (`bpm` is then the first bar's tempo and
   * `origin` is ignored), so the rhythm stays right when the tempo moves.
   */
  warp?: (t: number) => number
  /** tempo markings inside the song (bar index > 0) */
  tempoChanges?: { bar: number; bpm: number }[]
}

export { noteNameToMidi }

export function instrumentRange(tuningKey: string) {
  const t = getTuning(tuningKey)
  const tuning = t.notes.map(noteNameToMidi)
  const maxFret = t.instrument === 'bass' ? 20 : 24
  return { tuning, maxFret, bass: t.instrument === 'bass', minPitch: Math.min(...tuning), maxPitch: Math.max(...tuning) + maxFret }
}

export interface BuiltTab {
  score: alphaTab.model.Score
  tex: string
  notes: number
  bars: number
  dropped: number
}

export function buildTab(raw: RawNote[], s: TabSettings): BuiltTab {
  const r = instrumentRange(s.tuning)
  if (s.warp) {
    // place notes in musical time: seconds at the first bar's tempo, bar 1 at 0
    const w = s.warp, spb = 60 / s.bpm
    raw = raw.map((n) => {
      const a = w(n.start) * spb
      return { ...n, start: a, duration: Math.max(0.01, w(n.start + n.duration) * spb - a) }
    })
    s = { ...s, origin: 0 }
  }
  const clean = cleanupNotes(raw, {
    minPitch: r.minPitch,
    maxPitch: r.maxPitch,
    minAmplitude: s.minAmplitude,
    minDuration: 0.035,
    monophonic: s.monophonic,
  }).filter((n) => n.start >= s.origin - 0.12) // nothing before the count-in ends
  const events = quantize(clean, { bpm: s.bpm, origin: s.origin, slotsPerBeat: s.slotsPerBeat, monophonic: s.monophonic })
  const { positions, dropped } = assignFrets(events.map((e) => e.pitches), { tuning: r.tuning, maxFret: r.maxFret })
  const tex = songToTex({
    title: s.title || 'Untitled',
    tempo: Math.round(s.bpm),
    beatsPerBar: s.beatsPerBar,
    beatValue: s.beatValue,
    slotsPerBeat: s.slotsPerBeat,
    keySignature: s.keySignature,
    tempoChanges: s.tempoChanges,
    track: {
      name: r.bass ? 'Bass' : 'Guitar',
      tuning: r.tuning,
      program: r.bass ? 33 : 27,
      bass: r.bass,
      events,
      positions,
    },
  })
  const imp = new alphaTab.importer.AlphaTexImporter()
  imp.initFromString(tex, new alphaTab.Settings())
  const score = imp.readScore()
  return { score, tex, notes: events.length, bars: score.masterBars.length, dropped }
}
