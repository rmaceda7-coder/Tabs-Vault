import type { RawNote } from './notes'
import { detectPitch } from './pitch'

/**
 * Missing-fundamental correction.
 *
 * A bass recorded through a laptop or phone microphone (or at a low level) carries
 * little energy at its fundamental, so the pitch model often reports an overtone:
 * the octave (+12), the octave + fifth (+19), two octaves (+24) and so on. The
 * waveform still repeats at the fundamental's period, so a time-domain detector
 * (YIN) finds the played note. For each note we measure YIN just after the attack;
 * when the model's pitch is a harmonic of that reading, the note is moved down.
 *
 * Only meaningful for one note at a time (riffs, bass lines): in a chord the
 * waveform has no single period.
 */

/** Semitone distance from the fundamental to harmonics 2..6. */
const HARMONICS = [2, 3, 4, 5, 6].map((h) => 12 * Math.log2(h))
/** How close (semitones) the model pitch must be to a harmonic of the YIN reading. */
const TOLERANCE = 0.6

export interface FundamentalOptions {
  /** lowest and highest playable MIDI pitch of the instrument */
  minPitch: number
  maxPitch: number
  /** reference pitch the audio is tuned to (the model input is already at 440) */
  a4?: number
}

export interface PcmSource {
  pcm: Float32Array
  sampleRate: number
}

/** Fractional MIDI pitch of the audio at `start` seconds, or null if it is not clearly periodic. */
export function measurePitch(src: PcmSource, start: number, duration: number, minHz: number, a4 = 440): number | null {
  // Skip the pluck transient, then read up to 120 ms (at least two periods of the lowest note).
  const minLen = Math.ceil((2.2 * src.sampleRate) / minHz)
  const from = Math.floor((start + 0.02) * src.sampleRate)
  const len = Math.max(minLen, Math.floor(Math.min(0.12, Math.max(0.05, duration - 0.02)) * src.sampleRate))
  if (from < 0 || from + len > src.pcm.length) return null
  const r = detectPitch(src.pcm.subarray(from, from + len), src.sampleRate, minHz, 2000, 0.2)
  if (!r || r.clarity < 0.75) return null
  return 69 + 12 * Math.log2(r.hz / a4)
}

export function correctFundamentals(notes: RawNote[], src: PcmSource, o: FundamentalOptions): { notes: RawNote[]; corrected: number } {
  const a4 = o.a4 ?? 440
  const minHz = a4 * Math.pow(2, (o.minPitch - 1.5 - 69) / 12)
  let corrected = 0
  const out = notes.map((n) => {
    const measured = measurePitch(src, n.start, n.duration, minHz, a4)
    if (measured === null) return n
    const fundamental = Math.round(measured)
    if (fundamental < o.minPitch || fundamental > o.maxPitch || fundamental >= n.pitch) return n
    const gap = n.pitch - measured
    if (!HARMONICS.some((h) => Math.abs(gap - h) <= TOLERANCE)) return n
    corrected++
    return { ...n, pitch: fundamental }
  })
  return { notes: out, corrected }
}
