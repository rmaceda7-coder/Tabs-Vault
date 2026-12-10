/**
 * Pure post-processing of detected notes: cleanup, tempo / beat detection and
 * quantization to a rhythmic grid. No audio or browser APIs here, so it is unit-testable.
 */

export interface RawNote {
  /** MIDI pitch (E2 = 40, E1 = 28) */
  pitch: number
  /** seconds from the start of the audio */
  start: number
  duration: number
  /** 0..1 */
  amplitude: number
}

export interface CleanupOptions {
  minPitch: number
  maxPitch: number
  /** notes quieter than this (0..1) are dropped */
  minAmplitude: number
  /** notes shorter than this (seconds) are dropped */
  minDuration: number
  /** keep only one note at a time (riffs, bass lines) */
  monophonic: boolean
}

/** Notes starting closer than this are treated as played together (a chord / one attack). */
const SIMULTANEOUS = 0.035
/** Same-pitch notes this close to an attack (or this far inside a note) are one pluck. */
const REDETECT_WINDOW = 0.08

export function cleanupNotes(notes: RawNote[], o: CleanupOptions): RawNote[] {
  let out = notes
    .filter((n) => n.pitch >= o.minPitch && n.pitch <= o.maxPitch)
    .filter((n) => n.amplitude >= o.minAmplitude && n.duration >= o.minDuration)
    .map((n) => ({ ...n }))
    .sort((a, b) => a.start - b.start || b.amplitude - a.amplitude)

  // Same pitch re-detected while still sounding: merge into one note.
  const merged: RawNote[] = []
  for (const n of out) {
    const prev = merged.findLast((m) => m.pitch === n.pitch)
    // A re-detection of the same pluck: right at its attack, or well inside it. A note of the
    // same pitch starting near the end of the previous one is a fresh pluck (repeated notes).
    const sameAttack = prev && n.start - prev.start < REDETECT_WINDOW
    const wellInside = prev && n.start < prev.start + prev.duration - REDETECT_WINDOW
    if (prev && (sameAttack || wellInside)) {
      prev.duration = Math.max(prev.duration, n.start + n.duration - prev.start)
      prev.amplitude = Math.max(prev.amplitude, n.amplitude)
    } else {
      merged.push(n)
    }
  }
  out = merged

  if (o.monophonic) {
    const mono: RawNote[] = []
    for (const n of out) {
      const last = mono[mono.length - 1]
      if (last && n.start - last.start < SIMULTANEOUS) {
        // Same attack: keep the louder one (octave harmonics are usually quieter); ties go to the lower pitch.
        if (n.amplitude > last.amplitude * 1.15 || (Math.abs(n.amplitude - last.amplitude) <= last.amplitude * 0.15 && n.pitch < last.pitch)) {
          mono[mono.length - 1] = n
        }
        continue
      }
      if (last && last.start + last.duration > n.start) last.duration = Math.max(0.01, n.start - last.start)
      mono.push(n)
    }
    out = mono
  }
  return out
}

/**
 * Estimates tempo (quarter-note BPM) from note onsets by autocorrelating an onset envelope.
 * Returns null when there are too few notes to tell.
 */
export function estimateTempo(notes: RawNote[], minBpm = 60, maxBpm = 200): number | null {
  if (notes.length < 6) return null
  const res = 0.01 // 10 ms bins
  const end = Math.max(...notes.map((n) => n.start)) + 1
  const env = new Float64Array(Math.ceil(end / res) + 1)
  for (const n of notes) {
    // Small spread so slightly early/late onsets still line up.
    const i = Math.round(n.start / res)
    const w = 0.5 + n.amplitude
    env[i] += w
    if (i > 0) env[i - 1] += w * 0.5
    if (i + 1 < env.length) env[i + 1] += w * 0.5
  }
  let best = { bpm: 0, score: -Infinity }
  for (let bpm = minBpm; bpm <= maxBpm; bpm += 0.5) {
    const lag = 60 / bpm / res
    // Score the beat period plus its multiples, so the true beat beats its subdivisions.
    let score = 0
    for (const mult of [1, 2, 4]) {
      const l = lag * mult
      const li = Math.floor(l)
      const frac = l - li
      let s = 0
      for (let i = 0; i + li + 1 < env.length; i++) {
        if (env[i] === 0) continue
        s += env[i] * (env[i + li] * (1 - frac) + env[i + li + 1] * frac)
      }
      score += s / mult
    }
    // Mild preference for common tempos (90–140), to resolve half / double ambiguity.
    const prior = Math.exp(-Math.pow(Math.log2(bpm / 115), 2) * 1.5)
    score *= 0.6 + 0.4 * prior
    if (score > best.score) best = { bpm, score }
  }
  return Math.round(best.bpm)
}

/** Finds where the beat grid starts (seconds): the phase that best fits the note onsets. */
export function estimateGridOffset(notes: RawNote[], bpm: number, slotsPerBeat: number): number {
  if (notes.length === 0) return 0
  const slot = 60 / bpm / slotsPerBeat
  let best = { off: 0, err: Infinity }
  for (let off = 0; off < slot; off += 0.002) {
    let err = 0
    for (const n of notes) {
      const x = (n.start - off) / slot
      const d = x - Math.round(x)
      err += d * d * (0.5 + n.amplitude)
    }
    if (err < best.err) best = { off, err }
  }
  // The grid phase is only known modulo one slot; assume the first note is played on
  // the downbeat of bar 1 and snap the origin to the grid slot nearest to it.
  const first = Math.min(...notes.map((n) => n.start))
  return best.off + Math.round((first - best.off) / slot) * slot
}

/**
 * For recordings made with the metronome the grid start is known up to the audio
 * latency; this nudges it (within ±window seconds) to where the notes actually landed.
 */
export function refineGridOrigin(notes: RawNote[], bpm: number, slotsPerBeat: number, expected: number, window = 0.08): number {
  if (notes.length < 3) return expected
  const slot = 60 / bpm / slotsPerBeat
  let best = { off: expected, err: Infinity }
  for (let off = expected - window; off <= expected + window; off += 0.002) {
    let err = 0
    for (const n of notes) {
      const x = (n.start - off) / slot
      const d = x - Math.round(x)
      err += d * d * (0.5 + n.amplitude)
    }
    // Prefer staying near the measured latency when the fit is ambiguous.
    err += Math.pow((off - expected) / window, 2) * 0.05 * notes.length
    if (err < best.err) best = { off, err }
  }
  return best.off
}

/**
 * For recordings: where the player's grid really is, given where the click put bar 1.
 * Players sit consistently a little ahead of (or behind) the click; the creator plays
 * ~60 ms early at 128 BPM, which is half a 16th, so a 16th-grid fit cannot tell "early"
 * from "late" and the whole tab can slip by a 16th. On the 8th-note grid that offset is
 * unambiguous: take the median signed distance of the notes to the nearest 8th (robust
 * to the 16ths in between), then fine-tune within ±30 ms on the real grid.
 */
export function alignToBeat(notes: RawNote[], bpm: number, slotsPerBeat: number, expected: number, maxOffset = 0.1): number {
  if (notes.length < 4) return expected
  const half = 60 / bpm / 2
  const residuals = notes.map((n) => {
    const x = (n.start - expected) / half
    return (x - Math.round(x)) * half
  }).sort((a, b) => a - b)
  const median = residuals[Math.floor(residuals.length / 2)]
  const shifted = expected + Math.max(-maxOffset, Math.min(maxOffset, median))
  return refineGridOrigin(notes, bpm, slotsPerBeat, shifted, 0.03)
}

/**
 * For recordings: the tempo the player actually held. The metronome sets the target, but
 * a player can drift (the creator held ~123 against a 128 click, and by bar 8 every note
 * sat an eighth late). Searches ±10 % around the click tempo for the grid that best fits
 * the onsets (8th-note grid, from the click's bar 1); the click tempo wins unless another
 * fits clearly better.
 */
export function fitPlayedTempo(notes: RawNote[], clickBpm: number, origin: number, slotsPerBeat: number): { bpm: number; origin: number } {
  if (notes.length < 8) return { bpm: clickBpm, origin: alignToBeat(notes, clickBpm, slotsPerBeat, origin) }
  const fit = (bpm: number) => {
    const o = alignToBeat(notes, bpm, slotsPerBeat, origin)
    const half = 60 / bpm / 2
    let err = 0
    for (const n of notes) {
      const x = (n.start - o) / half
      err += Math.pow((x - Math.round(x)) * half, 2)
    }
    return { o, err: err / notes.length }
  }
  const base = fit(clickBpm)
  let best = { bpm: clickBpm, origin: base.o, err: base.err }
  for (let bpm = clickBpm * 0.9; bpm <= clickBpm * 1.1; bpm += 0.25) {
    const f = fit(bpm)
    if (f.err < best.err) best = { bpm, origin: f.o, err: f.err }
  }
  // keep the click tempo unless the other fit is clearly better (half the squared error)
  return best.err < base.err * 0.5 ? { bpm: Math.round(best.bpm * 4) / 4, origin: best.origin } : { bpm: clickBpm, origin: base.o }
}

export interface GridOptions {
  bpm: number
  /** time (s) of the first beat of bar 1 */
  origin: number
  /** 4 = sixteenth notes, 3 = eighth-note triplets */
  slotsPerBeat: 3 | 4
  /** one note per grid slot (the loudest), for riffs and bass lines */
  monophonic?: boolean
}

/** One attack on the grid: a single note or a chord. */
export interface GridEvent {
  slot: number
  length: number
  pitches: number[]
}

/** An octave note quieter than this fraction of the note below it is treated as an overtone. */
export const OVERTONE_RATIO = 0.6

/** Snaps notes to the grid and groups simultaneous attacks into chords. */
export function quantize(notes: RawNote[], g: GridOptions): GridEvent[] {
  const slotSec = 60 / g.bpm / g.slotsPerBeat
  const bySlot = new Map<number, { pitches: Set<number>; amp: Map<number, number>; ends: number[]; loudest: RawNote }>()
  const plain = new Set(notes.map((n) => Math.max(0, Math.round((n.start - g.origin) / slotSec))))
  for (const n of notes) {
    const x = (n.start - g.origin) / slotSec
    let slot = Math.max(0, Math.round(x))
    // A note almost exactly between a 16th and an 8th position reads as the simpler rhythm, as
    // a player writes it (take 9's A2 and take 10's D3 sat within 15 ms of half-way; 20 ms of
    // onset error flipped them). Real 16ths (a galop) sit on their own position.
    if (g.slotsPerBeat % 2 === 0 && slot % 2 === 1) {
      const even = x < slot ? slot - 1 : slot + 1
      if (Math.abs(x - even) < 0.62 && !plain.has(even)) slot = even
    }
    const endSlot = Math.max(slot + 1, Math.round((n.start + n.duration - g.origin) / slotSec))
    const e = bySlot.get(slot) ?? { pitches: new Set<number>(), amp: new Map<number, number>(), ends: [], loudest: n }
    e.pitches.add(n.pitch)
    e.amp.set(n.pitch, Math.max(e.amp.get(n.pitch) ?? 0, n.amplitude))
    e.ends.push(endSlot)
    if (n.amplitude > e.loudest.amplitude * 1.15 || (n.amplitude >= e.loudest.amplitude * 0.87 && n.pitch < e.loudest.pitch)) e.loudest = n
    bySlot.set(slot, e)
  }
  for (const e of bySlot.values()) {
    if (g.monophonic) {
      e.pitches = new Set([e.loudest.pitch])
      continue
    }
    // An octave above a much louder note is usually its overtone, not a played string.
    for (const p of [...e.pitches].sort((a, b) => a - b)) {
      const below = e.amp.get(p - 12)
      if (below !== undefined && e.pitches.has(p - 12) && (e.amp.get(p) ?? 0) < below * OVERTONE_RATIO) e.pitches.delete(p)
    }
  }
  const slots = [...bySlot.keys()].sort((a, b) => a - b)
  return slots.map((slot, i) => {
    const e = bySlot.get(slot)!
    const next = slots[i + 1] ?? Infinity
    const end = Math.min(Math.max(...e.ends), next)
    return { slot, length: Math.max(1, end - slot), pitches: [...e.pitches].sort((a, b) => a - b) }
  })
}
