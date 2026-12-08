import { TUNINGS, type Instrument } from './newSong'

/**
 * Tuning presets: the built-in ones plus custom tunings the user saved
 * (stored locally, so they are available in every screen).
 */

export interface TuningPreset {
  instrument: Instrument
  /** open-string notes, highest string first, e.g. ['F2','C2','G1','D1'] */
  notes: string[]
}

const STORAGE_KEY = 'tv.customTunings'

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const
const INDEX: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 }

export function noteNameToMidi(name: string): number {
  const m = /^([A-G](?:#|b)?)(-?\d)$/.exec(name.trim())
  if (!m) throw new Error(`Bad note name ${name}`)
  return INDEX[m[1]] + (Number(m[2]) + 1) * 12
}

export function midiToNoteName(m: number): string {
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1)
}

function readCustom(): Record<string, TuningPreset> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    const parsed = raw ? (JSON.parse(raw) as Record<string, TuningPreset>) : {}
    // Drop anything malformed rather than breaking every screen.
    return Object.fromEntries(Object.entries(parsed).filter(([, t]) => {
      try { return (t.instrument === 'guitar' || t.instrument === 'bass') && t.notes.length >= 1 && t.notes.every((n) => Number.isFinite(noteNameToMidi(n))) } catch { return false }
    }))
  } catch {
    return {}
  }
}

/** All tunings: built-in first, then the user's own. */
export function getTunings(): Record<string, TuningPreset> {
  return { ...TUNINGS, ...readCustom() }
}

export function getTuning(name: string): TuningPreset {
  return getTunings()[name] ?? TUNINGS['Guitar Standard (E)']
}

export function isCustomTuning(name: string): boolean {
  return !(name in TUNINGS) && name in readCustom()
}

export function saveCustomTuning(name: string, preset: TuningPreset) {
  const all = readCustom()
  all[name] = preset
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all))
}

export function deleteCustomTuning(name: string) {
  const all = readCustom()
  delete all[name]
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all))
}

/** Readable summary, low string first: "D1 G1 C2 F2". */
export const describeTuning = (t: TuningPreset) => [...t.notes].reverse().join(' ')
