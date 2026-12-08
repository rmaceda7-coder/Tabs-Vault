import type { RawNote } from './notes'

/**
 * Loudness gate. The pitch model reports confidence, not loudness, so a faint hum,
 * hiss or the room can produce "confident" notes. These helpers measure the real
 * signal level under each note and drop notes that are far quieter than the playing.
 */

export interface Envelope {
  /** RMS level per frame, in dBFS */
  db: Float32Array
  /** seconds per frame */
  hop: number
  /** loudest frame, dBFS */
  peakDb: number
}

const toDb = (rms: number) => (rms > 1e-9 ? 20 * Math.log10(rms) : -120)

export function loudnessEnvelope(pcm: Float32Array, sampleRate: number, hopSec = 0.01): Envelope {
  const hop = Math.max(1, Math.round(hopSec * sampleRate))
  const frames = Math.max(1, Math.ceil(pcm.length / hop))
  const db = new Float32Array(frames)
  let peakDb = -120
  for (let f = 0; f < frames; f++) {
    let sum = 0
    const end = Math.min(pcm.length, (f + 1) * hop)
    for (let i = f * hop; i < end; i++) sum += pcm[i] * pcm[i]
    const v = toDb(Math.sqrt(sum / Math.max(1, end - f * hop)))
    db[f] = v
    if (v > peakDb) peakDb = v
  }
  return { db, hop: hop / sampleRate, peakDb }
}

export interface GateOptions {
  /** drop notes quieter than the loudest playing by more than this (dB) */
  relativeDb: number
  /** drop notes below this absolute level (dBFS) */
  absoluteDb: number
}

export const DEFAULT_GATE: GateOptions = { relativeDb: 35, absoluteDb: -58 }

/** Level of a note: the loudest frame in its first 80 ms (the attack). */
function noteLevel(n: RawNote, env: Envelope): number {
  const a = Math.max(0, Math.floor(n.start / env.hop) - 1)
  const b = Math.min(env.db.length, Math.ceil((n.start + Math.min(n.duration, 0.08)) / env.hop) + 1)
  let m = -120
  for (let i = a; i < b; i++) m = Math.max(m, env.db[i])
  return m
}

export function gateNotes(notes: RawNote[], env: Envelope, o: GateOptions = DEFAULT_GATE): RawNote[] {
  const floor = Math.max(o.absoluteDb, env.peakDb - o.relativeDb)
  return notes.filter((n) => noteLevel(n, env) >= floor)
}

/** True when the whole take is too quiet to contain playing. */
export function isSilent(env: Envelope, o: GateOptions = DEFAULT_GATE): boolean {
  return env.peakDb < o.absoluteDb + 6
}
