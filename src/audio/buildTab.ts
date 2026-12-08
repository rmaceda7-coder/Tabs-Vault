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
