import type { Fretted } from './fretting'
import type { GridEvent } from './notes'

/**
 * Writes quantized, fretted events as alphaTex.
 * Notes longer than one notated value are split: single notes continue with a tie,
 * chords with a rest (alphaTab 1.9 cannot parse tied chords in alphaTex).
 */

export interface TexTrack {
  name: string
  /** MIDI open-string pitches, highest first */
  tuning: number[]
  /** General MIDI program (27 clean guitar, 33 finger bass) */
  program: number
  bass: boolean
  events: GridEvent[]
  positions: Fretted[][]
}

export interface TexSong {
  title: string
  tempo: number
  /** time signature */
  beatsPerBar: number
  beatValue: 2 | 4 | 8
  slotsPerBeat: 3 | 4
  /** alphaTex key signature: 'C', 'Bb', 'F#', or minor keys as 'Aminor' */
  keySignature?: string
  /** tempo markings inside the song: from bar index `bar` (0-based, > 0) on, play at `bpm` */
  tempoChanges?: { bar: number; bpm: number }[]
  track: TexTrack
}

/** Keys offered in the UI: label → alphaTex value. */
export const KEYS: [label: string, tex: string][] = [
  ['C major / A minor', 'C'], ['G major / E minor', 'G'], ['D major / B minor', 'D'], ['A major / F# minor', 'A'],
  ['E major / C# minor', 'E'], ['B major / G# minor', 'B'], ['F# major / D# minor', 'F#'], ['F major / D minor', 'F'],
  ['Bb major / G minor', 'Bb'], ['Eb major / C minor', 'Eb'], ['Ab major / F minor', 'Ab'], ['Db major / Bb minor', 'Db'],
]

const BS = String.fromCharCode(92)
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const midiName = (m: number) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1)
const quote = (s: string) => '"' + s.split(BS).join(BS + BS).split('"').join(BS + '"') + '"'

/** Notated value for a length in sixteenth-note slots (4-per-beat grid). */
const SIXTEENTH_PIECES: [number, string][] = [
  [16, '1'], [12, '2{d}'], [8, '2'], [6, '4{d}'], [4, '4'], [3, '8{d}'], [2, '8'], [1, '16'],
]
/** Notated value for a length in whole beats (triplet grid, beat = quarter). */
const BEAT_PIECES: [number, string][] = [[4, '1'], [3, '2{d}'], [2, '2'], [1, '4']]

/** Splits a run of slots into notated values. */
export function splitDuration(pos: number, len: number, slotsPerBeat: 3 | 4): string[] {
  const out: string[] = []
  while (len > 0) {
    if (slotsPerBeat === 4) {
      // Largest value that fits and does not cross the next beat unless it starts on one.
      const onBeat = pos % 4 === 0
      const room = onBeat ? len : Math.min(len, 4 - (pos % 4))
      const [size, v] = SIXTEENTH_PIECES.find(([s]) => s <= room)!
      out.push(v)
      pos += size
      len -= size
    } else if (pos % 3 === 0 && len >= 3) {
      const beats = Math.floor(len / 3)
      const [b, v] = BEAT_PIECES.find(([s]) => s <= beats)!
      out.push(v)
      pos += b * 3
      len -= b * 3
    } else {
      // Triplet eighth. A beat that contains one is written entirely in triplets,
      // so every triplet group is complete.
      out.push('8{tu 3}')
      pos += 1
      len -= 1
    }
  }
  return out
}

/** "3.4" style note list for a beat; strings are 1-based from the highest. */
function notesTex(frets: Fretted[]): string {
  if (frets.length === 1) return `${frets[0].fret}.${frets[0].string + 1}`
  return '(' + frets.map((f) => `${f.fret}.${f.string + 1}`).join(' ') + ')'
}

function withDuration(content: string, value: string): string {
  // value may carry effects ("4{d}", "8{tu 3}"): "3.4" + "4{d}" -> "3.4.4{d}"
  return `${content}.${value}`
}

export function songToTex(s: TexSong): string {
  const slotsPerQuarter = s.slotsPerBeat
  const barSlots = Math.round(s.beatsPerBar * (4 / s.beatValue) * slotsPerQuarter)
  const t = s.track

  // Timeline of segments (note or rest) per bar, splitting notes at bar lines.
  const lastEnd = t.events.reduce((m, e) => Math.max(m, e.slot + e.length), 0)
  const barCount = Math.max(1, Math.ceil(lastEnd / barSlots))
  const bars: string[] = []
  let ei = 0
  for (let b = 0; b < barCount; b++) {
    const barStart = b * barSlots
    const barEnd = barStart + barSlots
    const tokens: string[] = []
    let pos = barStart

    const rest = (len: number) => {
      for (const v of splitDuration(pos - barStart, len, s.slotsPerBeat)) tokens.push(`r.${v}`)
      pos += len
    }

    // Continuation of a note from the previous bar.
    const prev = ei > 0 ? t.events[ei - 1] : null
    if (prev && prev.slot + prev.length > barStart) {
      const len = Math.min(prev.slot + prev.length, barEnd) - barStart
      const frets = t.positions[ei - 1]
      for (const v of splitDuration(0, len, s.slotsPerBeat)) {
        tokens.push(frets.length === 1 ? withDuration(`-.${frets[0].string + 1}`, v) : `r.${v}`)
      }
      pos += len
    }

    while (ei < t.events.length && t.events[ei].slot < barEnd) {
      const e = t.events[ei]
      const frets = t.positions[ei]
      if (e.slot > pos) rest(e.slot - pos)
      const len = Math.min(e.slot + e.length, barEnd) - e.slot
      const pieces = splitDuration(e.slot - barStart, len, s.slotsPerBeat)
      pieces.forEach((v, i) => {
        if (frets.length === 0) tokens.push(`r.${v}`)
        else if (i === 0) tokens.push(withDuration(notesTex(frets), v))
        else tokens.push(frets.length === 1 ? withDuration(`-.${frets[0].string + 1}`, v) : `r.${v}`)
      })
      pos = e.slot + len
      ei++
    }
    if (pos < barEnd) rest(barEnd - pos)
    bars.push(tokens.join(' '))
  }

  const header = [
    `${BS}title ${quote(s.title)}`,
    `${BS}tempo ${s.tempo}`,
    '.',
    `${BS}track ${quote(t.name)}`,
    `${BS}staff {tabs}`,
    `${BS}tuning ${t.tuning.map(midiName).join(' ')}`,
    `${BS}instrument ${t.program}`,
  ]
  if (t.bass) header.push(`${BS}clef F4`)
  const ks = s.keySignature ? `${BS}ks ${s.keySignature} ` : ''
  const ts = ks + `${BS}ts ${s.beatsPerBar} ${s.beatValue} `
  for (const c of s.tempoChanges ?? []) {
    if (c.bar > 0 && c.bar < bars.length) bars[c.bar] = `${BS}tempo ${Math.round(c.bpm)} ` + bars[c.bar]
  }
  return header.join('\n') + '\n' + ts + bars.join(' | ')
}
