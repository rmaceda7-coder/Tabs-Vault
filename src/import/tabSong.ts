/**
 * The format every tab import produces (pasted text, a text file, and later a photo read by
 * Claude vision), before it becomes an alphaTab Score (`toScore.ts`).
 *
 * Strings are numbered as on paper: 1 = the top line = the highest string.
 */

export type Technique =
  | 'hammer' // hammer-on or pull-off to the next note on this string
  | 'slide' // slide to the next note on this string
  | 'bend' // full-step bend
  | 'vibrato'
  | 'dead' // muted "x" note
  | 'ghost' // "(5)"
  | 'palmMute'
  | 'letRing'
  | 'harmonic' // natural harmonic "<12>"

export const TECHNIQUES: readonly Technique[] = ['hammer', 'slide', 'bend', 'vibrato', 'dead', 'ghost', 'palmMute', 'letRing', 'harmonic']

export interface TabNote {
  /** 1 = highest string (the top line of the tab) */
  string: number
  fret: number
  techniques?: Technique[]
}

/** Note values: 1 = whole, 4 = quarter, 8 = eighth… */
export type NoteValue = 1 | 2 | 4 | 8 | 16 | 32
export const NOTE_VALUES: readonly NoteValue[] = [1, 2, 4, 8, 16, 32]

export interface TabBeat {
  /** no notes = a rest */
  notes: TabNote[]
  /** missing: the converter picks one (text tabs carry no rhythm) */
  duration?: NoteValue
  dotted?: boolean
  triplet?: boolean
}

export interface TabBar {
  beats: TabBeat[]
  /**
   * true: the source marked this bar (bar lines or explicit lengths), so the beats belong in
   * one bar. false: a run of notes without bar lines; the converter splits it into bars and
   * pads the end of the run with rests.
   */
  measured: boolean
  /** section name shown above the bar ("RIFF 1", "Chorus") */
  section?: string
}

export interface TabTrack {
  name?: string
  /** open-string notes, highest first ("F2", "C2", "G1", "D1"), when known */
  tuning?: string[]
  /** the string names written at the start of each line, highest first, as found ("F", "e") */
  labels?: string[]
  strings: number
  bars: TabBar[]
}

export interface ChordDiagram {
  name: string
  /** per string, highest first; null = not played */
  frets: (number | null)[]
  fingers?: (number | null)[]
}

export interface TabSong {
  title?: string
  artist?: string
  tempo?: number
  timeSignature?: [number, number]
  tracks: TabTrack[]
  chords?: ChordDiagram[]
  /** text found next to the tab that is not part of it (kept as the song's notes) */
  notes?: string[]
  /** things the user should check in the review */
  warnings: string[]
}

export const countNotes = (song: TabSong) =>
  song.tracks.reduce((n, t) => n + t.bars.reduce((m, b) => m + b.beats.reduce((k, beat) => k + beat.notes.length, 0), 0), 0)
