import type { RawNote } from './notes'

/**
 * Waveform note detector for single-note parts (bass lines, riffs).
 *
 * The pitch model is general-purpose and often misses or misreads low, clean bass
 * notes (weak fundamentals, long sustains re-detected as new notes). A single
 * vibrating string is much simpler: an attack is a jump in loudness, and the pitch
 * is the waveform's period (YIN). This detector does exactly that:
 *   1. attacks  = rises of the 10 ms loudness envelope,
 *   2. pitch    = median YIN reading over the start of each note,
 *   3. pitch changes inside a note (hammer-on, pull-off, slide) start a new note,
 *   4. a note ends at the next attack or when it fades well below its peak.
 * Attacks without a clear pitch can borrow one from the model (see `fillFromModel`).
 */

export interface MonoDetectOptions {
  minPitch: number
  maxPitch: number
  /** reference pitch of the audio (the model input is already shifted to 440) */
  a4?: number
  /** rise (dB) within ~30 ms that counts as an attack */
  riseDb?: number
  /** ignore everything quieter than the loudest playing by more than this (dB) */
  rangeDb?: number
  /** frames (10 ms) to look back for the dip before an attack; default 3 */
  lookback?: number
  /** find fast re-plucks of the same pitch inside a note (galops); default true */
  replucks?: boolean
  /** dip-and-rise (dB) that counts as a re-pluck; default 4 */
  repluckDb?: number
  /** open-string pitches (they can ring in sympathy under other notes) */
  openPitches?: number[]
  /** loudness window (s); default 1.1 periods of the lowest note */
  envelopeSec?: number
  /** split notes where the pitch moves (legato); default true */
  split?: boolean
}

export interface DetectedNote extends RawNote {
  /** false when no clear pitch was found (pitch is then NaN) */
  pitched: boolean
  /** true when the note began at a pitch change inside a sounding note (no new attack) */
  legato?: boolean
  /** size of the attack: dB rise of the envelope over ~30 ms */
  rise?: number
}

const HOP_SEC = 0.01
const MIN_GAP = 0.06

const toDb = (x: number) => (x > 1e-9 ? 20 * Math.log10(x) : -120)

/**
 * Loudness every 10 ms, measured over the last `winSec` (trailing window). The window
 * must be longer than one period of the lowest note: with 10 ms windows a G#1 (19 ms
 * period) flickered ±5–7 dB frame to frame, which faked attacks and endings.
 */
function envelope(pcm: Float32Array, sr: number, winSec = 0.01) {
  const hop = Math.round(HOP_SEC * sr)
  const win = Math.max(hop, Math.round(winSec * sr))
  const n = Math.floor(pcm.length / hop)
  const db = new Float32Array(n)
  for (let f = 0; f < n; f++) {
    const to = (f + 1) * hop, from = Math.max(0, to - win)
    let s = 0
    for (let i = from; i < to; i++) s += pcm[i] * pcm[i]
    db[f] = toDb(Math.sqrt(s / (to - from)))
  }
  return db
}

/**
 * 2nd-order low-pass (RBJ biquad, Butterworth Q). Attacks are found on the instrument's
 * own band, so a metronome click or pick noise bleeding into the mic is not a "note".
 */
export function lowPass(pcm: Float32Array, sr: number, fc: number): Float32Array {
  const w = (2 * Math.PI * Math.min(fc, sr * 0.45)) / sr
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2)
  const cos = Math.cos(w)
  const a0 = 1 + alpha
  const b0 = (1 - cos) / 2 / a0, b1 = (1 - cos) / a0, b2 = b0
  const a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0
  const out = new Float32Array(pcm.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < pcm.length; i++) {
    const x = pcm[i]
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    out[i] = y
    x2 = x1; x1 = x; y2 = y1; y1 = y
  }
  return out
}

/**
 * YIN that resists harmonic errors. Plain YIN takes the first dip under the threshold;
 * when the fundamental is weak, that dip can be a harmonic's period (B1 read as F#3).
 * A longer lag whose dip is much deeper is the true period. A genuinely high note does
 * not have a much deeper dip at 2× or 3× its period (those are about as deep), so this
 * does not pull correct notes down an octave. Returns Hz, or null if not periodic.
 */
export function yinLowest(buf: Float32Array, sr: number, minHz: number, maxHz: number, threshold = 0.2, first?: { hz: number }): number | null {
  const maxLag = Math.min(Math.floor(sr / minHz), Math.floor(buf.length / 2))
  const minLag = Math.max(2, Math.floor(sr / maxHz))
  if (maxLag <= minLag + 2) return null
  const W = buf.length - maxLag
  const cmnd = new Float32Array(maxLag + 2)
  cmnd[0] = 1
  let running = 0
  for (let tau = 1; tau <= maxLag + 1 && tau < buf.length - W; tau++) {
    let sum = 0
    for (let i = 0; i < W; i++) {
      const x = buf[i] - buf[i + tau]
      sum += x * x
    }
    running += sum
    cmnd[tau] = running > 0 ? (sum * tau) / running : 1
  }
  let tau = -1
  for (let t = minLag; t <= maxLag; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 <= maxLag && cmnd[t + 1] < cmnd[t]) t++
      tau = t
      break
    }
  }
  if (tau < 0) return null
  // A much deeper local minimum at a longer lag = the real period.
  let best = tau
  for (let t = tau + 2; t < maxLag; t++) {
    if (cmnd[t] < cmnd[t - 1] && cmnd[t] <= cmnd[t + 1] && cmnd[t] < cmnd[best] * 0.6 && cmnd[best] - cmnd[t] > 0.04) best = t
  }
  if (1 - cmnd[best] < 0.7) return null
  if (first) first.hz = sr / tau
  const a = cmnd[best - 1], b = cmnd[best], c = cmnd[best + 1]
  const denom = a + c - 2 * b
  const shift = denom !== 0 ? (a - c) / (2 * denom) : 0
  return sr / (best + shift)
}

/** Magnitude (dB) of one frequency over a stretch of audio (Goertzel), Hann-windowed. */
function toneDb(pcm: Float32Array, sr: number, from: number, to: number, hz: number): number {
  const n = to - from
  if (n < 32) return -120
  const w = (2 * Math.PI * hz) / sr
  let re = 0, im = 0
  for (let i = 0; i < n; i++) {
    const v = pcm[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)))
    re += v * Math.cos(w * i); im += v * Math.sin(w * i)
  }
  return 20 * Math.log10(Math.sqrt(re * re + im * im) / n + 1e-12)
}

/** dB the attack at `t0` added at `midi` (after vs just before); Infinity at the edges. */
function attackGain(pcm: Float32Array, sr: number, t0: number, a4: number, midi: number): number {
  const hz = a4 * Math.pow(2, (midi - 69) / 12)
  const len = Math.max(Math.round(0.08 * sr), Math.ceil((4 * sr) / hz))
  const before = Math.floor((t0 - 0.005) * sr) - len, after = Math.floor((t0 + 0.02) * sr)
  if (before < 0 || after + len > pcm.length) return Infinity
  const peak = (from: number) => Math.max(...[-30, 0, 30].map((c) => toneDb(pcm, sr, from, from + len, hz * Math.pow(2, c / 1200))))
  return peak(after) - peak(before)
}

/** True when the attack at `t0` clearly added energy at `midi` (≥ 6 dB vs just before it). */
function attackAddedAt(pcm: Float32Array, sr: number, t0: number, a4: number, midi: number): boolean {
  return attackGain(pcm, sr, t0, a4, midi) >= 6
}

/**
 * True when a reading of `hz` is really the 2nd harmonic of the note an octave below.
 * A bass with a weak fundamental can vibrate almost purely at twice its frequency (the
 * creator's F2 on G-string 10 read as F3), but its 3rd harmonic still sounds at 1.5 × hz,
 * where a real note at `hz` has nothing. Measured over the note (up to 0.4 s).
 */
function isOctaveTooHigh(pcm: Float32Array, sr: number, t0: number, t1: number, hz: number): boolean {
  const from = Math.floor((t0 + 0.03) * sr), to = Math.min(pcm.length, Math.floor(Math.min(t1, t0 + 0.4) * sr))
  if (to - from < (4 * sr) / hz) return false
  // the note may sit up to ~40 cents off the rounded pitch: take the peak around each frequency
  const peak = (f: number) => Math.max(...[-40, -20, 0, 20, 40].map((c) => toneDb(pcm, sr, from, to, f * Math.pow(2, c / 1200))))
  const main = peak(hz)
  const between = peak(hz * 1.5)
  // the mid-octave partials of the lower note: within 26 dB of the reading
  return between > main - 26
}

/**
 * Octave errors in a line: a note that leaps 9+ semitones above both
 * neighbours, would sit within a fourth of them an octave lower, and carries the lower
 * note's 3rd harmonic. Both clues are needed: riffs are full of real octaves and fifths.
 */
function fixOctaveLeaps(notes: DetectedNote[], pcm: Float32Array, sr: number, a4: number, minPitch: number, maxPitch: number, opens: Set<number> = new Set()): DetectedNote[] {
  // neighbours as the player hears them: skip the open-string ring between two notes that
  // dropStringNoise removes later (take 8: F2 read as F1 next to a 0.1 s open G1)
  const pitched = notes.filter((n) => n.pitched && !(n.legato && opens.has(n.pitch) && n.duration < 0.13))
  for (let i = 0; i < pitched.length; i++) {
    const n = pitched[i]
    // neighbours with another pitch: a run read an octave off (take 15: F2 ×9 on G-string 10,
    // several in a row read as F3) is judged against the notes around the run
    let a = i - 1, b = i + 1
    while (a >= 0 && pitched[a].pitch === n.pitch) a--
    while (b < pitched.length && pitched[b].pitch === n.pitch) b++
    const prev = pitched[a], next = pitched[b]
    const near = [prev, next].filter((m): m is DetectedNote => !!m).map((m) => m.pitch)
    if (!near.length) continue
    const hz = a4 * Math.pow(2, (n.pitch - 69) / 12)
    // an open string read as its 2nd or 3rd harmonic (take 15's riff 3: open G1 with a silent
    // fundamental, plucked while the G2 before it still rings, read as G2 or as its own D3)
    // (take 16: also read as its 4th harmonic, G3)
    // (each open string it could be a harmonic of: G3 is 3 × C2 and 4 × G1)
    const open = ([[12, 2], [19, 3], [24, 4]] as const).map(([d, k]) => ({ q: n.pitch - d, k }))
      .find(({ q, k }) => opens.has(q) && isOpenStringUnder(pcm, sr, n.start, n.start + n.duration, a4 * Math.pow(2, (q - 69) / 12), k))
    if (open) { n.pitch = open.q; continue }
    // the reverse: only the octave sounds; the reading's own 3rd and 5th harmonics are missing
    // (take 16: G2 on C-string 7 read as the open G1; G#2 on C8 read as G#1 after a slide)
    if (n.pitch + 12 <= maxPitch && isOctaveUp(pcm, sr, n.start, n.start + n.duration, hz)) { n.pitch += 12; continue }
    // read an octave too high: leaps up away from both neighbours, fits an octave down
    if (n.pitch - 12 >= minPitch && Math.min(...near.map((p) => n.pitch - p)) >= 7 &&
        Math.min(...near.map((p) => Math.abs(n.pitch - 12 - p))) <= 5 &&
        isOctaveTooHigh(pcm, sr, n.start, n.start + n.duration, hz)) { n.pitch -= 12; continue }
    // an open string read under a note an octave up (take 11: C3 on F7 read as C2, with the open
    // G string's G3 ringing in sympathy making both repeat at C2's period). The C2 string itself
    // is silent: no fundamental, and only its even harmonics (= C3's own) sound. Real open-string
    // notes in takes 1–11 keep 3f within 5 dB of 4f; this one was 13 dB under, 5f 26 dB under.
    if (opens.has(n.pitch) && n.pitch + 12 <= maxPitch && onlyEvenHarmonics(pcm, sr, n.start, n.start + n.duration, hz)) { n.pitch += 12; continue }
    // read an octave too low: leaps down away from both neighbours, fits an octave up,
    // and lacks the 3rd harmonic every real note at this pitch has (3 × f)
    if (n.pitch + 12 <= maxPitch && Math.min(...near.map((p) => p - n.pitch)) >= 7 &&
        Math.min(...near.map((p) => Math.abs(n.pitch + 12 - p))) <= 5 &&
        isOctaveTooLow(pcm, sr, n.start, n.start + n.duration, hz)) n.pitch += 12
  }
  return notes
}

/**
 * True when the open string at `hz` sounds under a reading `k` times above it (2 or 3): its
 * partials that the reading cannot have are close to its strongest 2nd–4th harmonic. That
 * means the 5th within 18 dB, plus the 3rd (k = 2) or the 2nd (k = 3); for k = 4 the 3rd within
 * 18 dB and the 5th within 24. Take 15: real open G1
 * plucks have the 5th 9–16 dB under, real G2 notes (C-string 7) 24–44 dB under. Take 7's A2
 * over D1 has the 5th 17 dB under, but its 2nd 40+ dB under (no D1 was plucked).
 */
function isOpenStringUnder(pcm: Float32Array, sr: number, t0: number, t1: number, hz: number, k: number): boolean {
  const from = Math.floor((t0 + 0.01) * sr), to = Math.min(pcm.length, Math.floor(Math.min(t1, t0 + 0.4) * sr))
  if (to - from < (4 * sr) / (5 * hz)) return false
  const peak = (f: number) => Math.max(...[-30, 0, 30].map((c) => toneDb(pcm, sr, from, to, f * Math.pow(2, c / 1200))))
  const [h2, h3, h4, h5] = [2, 3, 4, 5].map((m) => peak(m * hz))
  const top = Math.max(h2, h3, h4)
  // k = 2: the 3rd within 18 dB. k = 3: the 2nd within 32 dB (open G1 read as D3: 24–26 dB
  // under; A2 read over D1: 40+ dB under). The 4th proves nothing for k = 3: a neighbouring
  // open string ringing in sympathy can sound there (D1's 4th = D3 = open G1's 3rd).
  // k = 4 (read as G3): the 3rd within 18 dB, the 5th within 24
  if (k === 4) return h3 > top - 18 && h5 > top - 24
  const own = k === 2 ? h3 > top - 18 : h2 > top - 32
  return h5 > top - 18 && own
}

/**
 * True when a note read at `hz` is the note an octave up: the reading's own 3rd and 5th
 * harmonics are well under the strongest of its 2nd–4th (3rd 15+ dB, 5th 30+ dB).
 * Take 16: G2 read as G1 had the 5th 38 dB under; real open G1 plucks have the 3rd within 8 dB.
 * The 4th must also be 6+ dB over the 2nd.
 */
function isOctaveUp(pcm: Float32Array, sr: number, t0: number, t1: number, hz: number): boolean {
  const from = Math.floor((t0 + 0.01) * sr), to = Math.min(pcm.length, Math.floor(Math.min(t1, t0 + 0.4) * sr))
  if (to - from < (4 * sr) / (5 * hz)) return false
  const peak = (f: number) => Math.max(...[-30, 0, 30].map((c) => toneDb(pcm, sr, from, to, f * Math.pow(2, c / 1200))))
  const [h2, h3, h4, h5] = [2, 3, 4, 5].map((m) => peak(m * hz))
  const top = Math.max(h2, h3, h4)
  // and the octave note shows the shape every note has through this rig: its own fundamental
  // (the string's 2nd) weak, its octave (the string's 4th) strong. A real F2 fretted on G10
  // also lacks the open string's 3rd and 5th, but there the 2nd dominates (takes 5 and 7).
  return h3 < top - 15 && h5 < top - 30 && h4 > h2 + 6
}

/** True when a note read at `hz` sounds only its even harmonics: it is the note an octave up. */
function onlyEvenHarmonics(pcm: Float32Array, sr: number, t0: number, t1: number, hz: number): boolean {
  const from = Math.floor((t0 + 0.03) * sr), to = Math.min(pcm.length, Math.floor(Math.min(t1, t0 + 0.4) * sr))
  if (to - from < (4 * sr) / hz) return false
  const peak = (f: number) => Math.max(...[-40, -20, 0, 20, 40].map((c) => toneDb(pcm, sr, from, to, f * Math.pow(2, c / 1200))))
  const [h1, h2, h3, h4, h5] = [1, 2, 3, 4, 5].map((k) => peak(hz * k))
  return h1 < h2 - 30 && h3 < h4 - 8 && h5 < h4 - 15
}

/** True when a reading of `hz` is really the note an octave up: no energy at 3 × hz. */
function isOctaveTooLow(pcm: Float32Array, sr: number, t0: number, t1: number, hz: number): boolean {
  const from = Math.floor((t0 + 0.03) * sr), to = Math.min(pcm.length, Math.floor(Math.min(t1, t0 + 0.4) * sr))
  if (to - from < (4 * sr) / hz) return false
  const peak = (f: number) => Math.max(...[-40, -20, 0, 20, 40].map((c) => toneDb(pcm, sr, from, to, f * Math.pow(2, c / 1200))))
  // against the stronger of 2 × and 4 × hz: on this bass the octave note's own fundamental is
  // often weak next to its 2nd harmonic (take 8: F2 read as F1, C3 43 dB under F3)
  return peak(hz * 3) < Math.max(peak(hz * 2), peak(hz * 4)) - 26
}

function median(v: number[]) {
  const s = [...v].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

export function detectMonoNotes(pcm: Float32Array, sr: number, o: MonoDetectOptions): DetectedNote[] {
  const a4 = o.a4 ?? 440
  const riseDb = o.riseDb ?? 6
  // Loudness of the instrument's own band (up to the 4th harmonic of its highest note).
  const bandTop = Math.max(400, Math.min(1500, 4 * a4 * Math.pow(2, (o.maxPitch - 69) / 12)))
  // window ≥ 1.1 periods of the lowest note (≥ 10 ms)
  const lowestHz = a4 * Math.pow(2, (o.minPitch - 69) / 12)
  const band = lowPass(pcm, sr, bandTop)
  const db = envelope(band, sr, o.envelopeSec ?? Math.max(0.01, 1.1 / lowestHz))
  if (db.length < 4) return []
  // The real frame length: 221 samples at 22.05 kHz is 10.023 ms, not 10 ms. Counting
  // frames as 10 ms put attacks 0.23 % early: 80 ms by 36 s, so on long takes the pitch
  // was read on the previous note (0.5 s off by the end of a 3-minute take).
  const hopSec = Math.round(HOP_SEC * sr) / sr
  let peak = -120
  for (const v of db) peak = Math.max(peak, v)
  // Background (hum, hiss): the quietest 10 % of the take. Notes must stand well above it.
  // A long take played almost non-stop has far less than 10 % silence, and that percentile
  // then lands on the playing itself (a 3-minute take gave 1 note). Background is steady,
  // so when the take's quietest second is much quieter still, that second is the background.
  const sorted = [...db].sort((a, b) => a - b)
  const q10 = sorted[Math.floor(db.length * 0.1)]
  const quietestSecond = sorted[Math.min(Math.floor(db.length * 0.1), Math.round(1 / hopSec))]
  const noise = q10 - quietestSecond > 10 ? quietestSecond : q10
  const floor = Math.max(-58, peak - (o.rangeDb ?? 35), noise + 10)

  // 1. Attacks: the envelope rises by riseDb above its quietest point in the last `look` frames.
  const look = o.lookback ?? 3
  const onsets: number[] = []
  const rises: number[] = []
  for (let i = 3; i < db.length; i++) {
    if (db[i] < floor + 6) continue
    // quietest point just before (a re-pluck of a ringing string: finger touch dip, then attack)
    let low = Infinity
    for (let b = 1; b <= look && i - b >= 0; b++) low = Math.min(low, db[i - b])
    if (db[i] - low < riseDb) continue
    // the attack starts where the rise begins
    let j = i
    while (j > i - look && j > 0 && db[j - 1] > low + 0.5) j--
    const t = j * hopSec
    if (onsets.length && t - onsets[onsets.length - 1] < MIN_GAP) continue
    onsets.push(t)
    rises.push(Math.max(...Array.from(db.subarray(i, Math.min(db.length, i + 4)))) - low)
  }

  // 2. Pitch track: YIN every 15 ms (window long enough for two periods of the lowest note).
  const minHz = a4 * Math.pow(2, (o.minPitch - 1.5 - 69) / 12)
  const maxHz = a4 * Math.pow(2, (o.maxPitch + 1.5 - 69) / 12)
  const win = Math.ceil((2.2 * sr) / minHz)
  const toMidi = (hz: number) => 69 + 12 * Math.log2(hz / a4)
  const opens = new Set(o.openPitches ?? [])
  /** lowest-period reading and plain first-dip reading (they differ when a lower period wins) */
  const readAt = (t: number): { m: number; m1: number } | null => {
    const from = Math.floor(t * sr)
    if (from < 0 || from + win > pcm.length) return null
    const first = { hz: 0 }
    const hz = yinLowest(pcm.subarray(from, from + win), sr, minHz, maxHz, 0.2, first)
    if (hz === null) return null
    const m = toMidi(hz)
    return m >= o.minPitch - 0.5 && m <= o.maxPitch + 0.5 ? { m, m1: toMidi(first.hz) } : null
  }

  const notes: DetectedNote[] = []
  for (let k = 0; k < onsets.length; k++) {
    const start = onsets[k]
    const next = k + 1 < onsets.length ? onsets[k + 1] : db.length * hopSec
    // 4. End: the next attack, or the level falls 30 dB under the note's peak (or under the floor).
    const f0 = Math.round(start / hopSec)
    let notePeak = -120
    for (let f = f0; f < Math.min(db.length, f0 + 8); f++) notePeak = Math.max(notePeak, db[f])
    let end = next
    for (let f = f0 + 3; f < Math.round(next / hopSec) && f < db.length; f++) {
      if (db[f] < Math.max(floor, notePeak - 30)) { end = f * hopSec; break }
    }
    if (end - start < 0.03) end = Math.min(next, start + 0.03)

    // Readings from 25 ms after the attack (skip the pluck transient) to the end.
    const readings: { t: number; m: number; m1: number }[] = []
    // Never read across the next attack (a still-ringing previous note would leak in). The
    // hand gets ready for the next pluck (finger on the string) ~40 ms before its attack.
    const lastRead = Math.min(end + 0.03, next - 0.04)
    for (let t = start + 0.025; t + win / sr <= lastRead && t < start + 4; t += 0.015) {
      const r = readAt(t)
      if (r !== null) readings.push({ t, ...r })
    }
    // Short notes (fast 16ths): no full-length window fits before the next attack. Use the
    // longest window that does; it can still read any note above its own lowest pitch.
    if (readings.length === 0) {
      const t = start + 0.012
      const room = Math.floor((next - 0.003 - t) * sr)
      for (let m0 = o.minPitch; m0 <= o.maxPitch; m0 += 2) {
        const lo = a4 * Math.pow(2, (m0 - 1.5 - 69) / 12)
        const w = Math.ceil((2.2 * sr) / lo)
        if (w > room) continue
        const from = Math.floor(t * sr)
        if (from + w > pcm.length) break
        const hz = yinLowest(pcm.subarray(from, from + w), sr, lo, maxHz)
        if (hz !== null) {
          const m = 69 + 12 * Math.log2(hz / a4)
          if (m >= m0 - 0.5 && m <= o.maxPitch + 0.5) readings.push({ t, m, m1: m })
        }
        break
      }
    }
    const amplitude = Math.min(1, Math.max(0.05, (notePeak - floor) / Math.max(1, peak - floor)))
    if (readings.length === 0) {
      notes.push({ pitch: NaN, start, duration: end - start, amplitude, pitched: false, rise: rises[k] })
      continue
    }

    // 3. Split where the pitch moves to a new, stable note (legato: hammer-on, pull-off, slide).
    let segStart = 0
    const prevPitch = [...notes].reverse().find((x) => x.pitched)?.pitch
    const flush = (from: number, to: number, t0: number, t1: number) => {
      const head = readings.slice(from, Math.min(to, from + 8)).map((r) => r.m)
      let pitch = Math.round(median(head))
      // A lower period won over the plain reading (pitch p1 a harmonic above). Real when the
      // played note lacks its fundamental; wrong when an open string rings underneath in
      // sympathy (only open strings do: D2 and A2 over a ringing D1 repeat at D1's period). By what the
      // attack added: a plucked note jumps in energy at its own pitch.
      const p1 = Math.round(median(readings.slice(from, Math.min(to, from + 8)).map((r) => r.m1)))
      if (opens.has(pitch) && p1 - pitch >= 7 && p1 <= o.maxPitch && attackAddedAt(pcm, sr, t0, a4, p1) && !attackAddedAt(pcm, sr, t0, a4, pitch)) pitch = p1
      // Both readings on an open string the attack did not add to: the new note and a held
      // string's overtone repeat together at that string's period (take 10: A2 over D2's D3 →
      // D1's period, with a D1 hum underneath). The note is the harmonic of it the attack added.
      // Only when the note before is itself a harmonic of that open string (its overtones are
      // what the new note mixes with): a real open-string pluck after C2 (riff 1's G0) is kept.
      else if (from === 0 && opens.has(pitch) && prevPitch !== undefined && [12, 19, 24].includes(prevPitch - pitch) &&
          !attackAddedAt(pcm, sr, t0, a4, pitch) && attackGain(pcm, sr, t0, a4, pitch + 12) < 6) {
        let best = { p: pitch, gain: 12 }
        for (const k of [12, 19, 24, 28, 31]) {
          const p = pitch + k
          if (p > o.maxPitch) break
          const gain = attackGain(pcm, sr, t0, a4, p)
          if (gain > best.gain) best = { p, gain }
        }
        pitch = best.p
      }
      // the plain reading moved (a harmonic settling onto the fundamental) but the note did not:
      // one note, not a legato pair (take 7: A1 heard as A1 + A1 0.1 s apart)
      const last = notes[notes.length - 1]
      if (from > 0 && last && last.pitch === pitch && Math.abs(last.start + last.duration - t0) < 0.02) {
        last.duration = Math.max(0.03, t1 - last.start)
        return
      }
      notes.push({ pitch, start: t0, duration: Math.max(0.03, t1 - t0), amplitude, pitched: true, legato: from > 0, rise: from > 0 ? 0 : rises[k] })
    }
    // pitch changes are tracked on the plain reading: the lowest-period reading can lock onto an
    // open string ringing in sympathy (D1 under A2), which hides real changes
    let current = Math.round(median(readings.slice(0, Math.min(readings.length, 4)).map((r) => r.m1)))
    for (let i = 1; i + 2 < readings.length; i++) {
      const a = Math.round(readings[i].m1), b = Math.round(readings[i + 1].m1), c = Math.round(readings[i + 2].m1)
      // three readings in a row (45 ms) on another note, not an octave/fifth glitch of the current one
      if (o.split !== false && a === b && b === c && a !== current && ![12, 19, 24, -12].includes(a - current)) {
        flush(segStart, i, segStart === 0 ? start : readings[segStart].t - 0.01, readings[i].t - 0.01)
        segStart = i
        current = a
      }
    }
    flush(segStart, readings.length, segStart === 0 ? start : readings[segStart].t - 0.01, end)
  }
  const split = o.replucks === false ? notes : splitReplucks(notes, band, sr, a4, o.repluckDb ?? 4)
  const plucked = o.split === false ? split : findCrossStringPlucks(split, pcm, sr, a4, o.minPitch, o.maxPitch, opens)
  return fixOctaveLeaps(plucked, pcm, sr, a4, o.minPitch, o.maxPitch, opens)
}

/** In-place radix-2 FFT (re, im of length 2^k). */
function fft(re: Float32Array, im: Float32Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr
        re[b] = re[a] - xr; im[b] = im[a] - xi
        re[a] += xr; im[a] += xi
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t
      }
    }
  }
}

/**
 * A note plucked on another string while the previous one still rings (the creator holds
 * the hand in position: D2 on G7 keeps sounding under A2 on C9) adds no overall loudness,
 * so it has no attack, and the waveform's period stays a mix of both strings. What does
 * change is the spectrum: the new note's harmonics jump up together. Inside each note, and
 * at every pitch-change split, this finds where some other pitch's harmonics rise by
 * `RISE` dB on average (just after vs just before) and starts a note there with that pitch.
 */
const CROSS_RISE = 10
const PEAK_LEAD = 0.02
function findCrossStringPlucks(notes: DetectedNote[], pcm: Float32Array, sr: number, a4: number, minPitch: number, maxPitch: number, opens: Set<number>): DetectedNote[] {
  const N = 2048, half = 0.05, hop = 0.01
  const maxBin = Math.min(N / 2 - 1, Math.ceil((3.2 * a4 * Math.pow(2, (maxPitch - 69) / 12) * N) / sr))
  const hann = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)))
  const cache = new Map<number, Float32Array>()
  /** log-magnitude spectrum of the 93 ms window centred on frame f (time f × hop) */
  const spec = (f: number): Float32Array | null => {
    const hit = cache.get(f)
    if (hit) return hit
    const c = Math.round(f * hop * sr), from = c - N / 2
    if (from < 0 || from + N > pcm.length) return null
    const re = new Float32Array(N), im = new Float32Array(N)
    for (let i = 0; i < N; i++) re[i] = pcm[from + i] * hann[i]
    fft(re, im)
    const out = new Float32Array(maxBin + 2)
    for (let b = 0; b <= maxBin + 1; b++) out[b] = 10 * Math.log10(re[b] * re[b] + im[b] * im[b] + 1e-12)
    cache.set(f, out)
    return out
  }
  const hzOf = (p: number) => a4 * Math.pow(2, (p - 69) / 12)
  /** mean level of harmonics 1–3 of pitch p (the louder of the two nearest bins) */
  const sal = (s: Float32Array, p: number) => {
    let sum = 0
    for (let k = 1; k <= 3; k++) {
      const x = (k * hzOf(p) * N) / sr, b = Math.floor(x)
      sum += Math.max(s[b] ?? -120, s[b + 1] ?? -120)
    }
    return sum / 3
  }
  /** the pitch whose harmonics rose most at time t, with the rise (dB) and how prominent it is after */
  const bestRise = (t: number) => {
    const f = Math.round(t / hop), d = Math.round(half / hop)
    const pre = spec(f - d), post = spec(f + d)
    if (!pre || !post) return null
    let best = { p: 0, rise: -Infinity, level: -Infinity }, top = -Infinity
    for (let p = minPitch; p <= maxPitch; p++) {
      const after = sal(post, p), rise = after - sal(pre, p)
      top = Math.max(top, after)
      if (rise > best.rise) best = { p, rise, level: after }
    }
    return { ...best, prominent: best.level >= top - 12 || best.rise >= 20 }
  }
  /**
   * Precise start of pitch p near t: its fundamental and 2nd harmonic measured over a short
   * window (25 ms, at least two periods) every 5 ms; the note starts where that level first
   * comes within 6 dB of its peak (the 93 ms spectra only place it within ~50 ms).
   */
  const startOf = (t: number, p: number) => {
    const hz = hzOf(p), len = Math.round(Math.max(0.025, 2 / hz) * sr)
    const lv: { u: number; db: number }[] = []
    for (let u = t - 0.08; u <= t + 0.06; u += 0.005) {
      const a = Math.floor(u * sr)
      if (a < 0 || a + len > pcm.length) continue
      lv.push({ u, db: Math.max(toneDb(pcm, sr, a, a + len, hz), toneDb(pcm, sr, a, a + len, 2 * hz)) })
    }
    if (!lv.length) return t
    const top = Math.max(...lv.map((x) => x.db))
    // the quietest point before the peak, then the first frame back within 6 dB of the peak
    const iTop = lv.findIndex((x) => x.db === top)
    let iLow = 0
    for (let i = 0; i <= iTop; i++) if (lv[i].db <= lv[iLow].db) iLow = i
    const hit = lv.slice(iLow, iTop + 1).find((x) => x.db >= top - 6)
    return hit ? hit.u + len / sr / 2 : t
  }
  /** rise (dB) of pitch p's harmonics at time t */
  const riseOf = (t: number, p: number) => {
    const f = Math.round(t / hop), d = Math.round(half / hop)
    const pre = spec(f - d), post = spec(f + d)
    return pre && post ? sal(post, p) - sal(pre, p) : null
  }
  /** exact pitch near p from the rise of harmonics 1–3 (Goertzel over 120 ms either side) */
  const refine = (t: number, p0: number, maxLen = 0.12) => {
    const len = Math.round(Math.min(0.12, maxLen) * sr), a = Math.floor((t + 0.01) * sr), b = Math.floor((t - 0.01) * sr) - len
    if (b < 0 || a + len > pcm.length) return p0
    let best = p0, bestRise = -Infinity
    for (const p of [p0 - 1, p0, p0 + 1, p0 - 12]) {
      if (p < minPitch || p > maxPitch) continue
      let r = 0
      for (let k = 1; k <= 3; k++) r += toneDb(pcm, sr, a, a + len, k * hzOf(p)) - toneDb(pcm, sr, b, b + len, k * hzOf(p))
      // an octave lower must explain the rise clearly better (its odd harmonics rose too)
      if (r / 3 > bestRise + (p === p0 - 12 ? 3 : 0)) { bestRise = r / 3; best = p }
    }
    return best
  }
  /** level (dB) of pitch p's fundamental over 120 ms after t, and its rise against 120 ms before */
  const fund = (t: number, p: number, maxLen = 0.12) => {
    const len = Math.round(Math.min(0.12, maxLen) * sr), a = Math.floor((t + 0.01) * sr), b = Math.floor((t - 0.01) * sr) - len
    if (b < 0 || a + len > pcm.length) return { level: -120, rise: 0, between: 0 }
    const hz = hzOf(p)
    const peak = (from: number, f: number) => Math.max(...[-30, 0, 30].map((c) => toneDb(pcm, sr, from, from + len, f * Math.pow(2, c / 1200))))
    const level = peak(a, hz)
    // rise half-way between harmonics 1 and 2: a tone leaves it alone, noise does not
    return { level, rise: level - peak(b, hz), between: peak(a, hz * 1.5) - peak(b, hz * 1.5) }
  }
  /**
   * A real pluck of p makes p's own fundamental appear (weak on this bass, but rising);
   * finger and fret noise only stirs upper harmonics. Moving an octave up also needs the
   * old pitch's fundamental to be essentially gone (D3 over a ringing D2 read as D2).
   */
  const plucked = (t: number, p0: number, old: number, maxLen = 0.12): number | null => {
    let p = p0
    let f = fund(t, p, maxLen)
    if (f.rise < CROSS_RISE || f.rise - f.between < 8) return null
    // a rise at p can be the upper harmonic of a lower note that started (F2's 3rd harmonic
    // is C4): the lowest pitch whose own fundamental rose about as clearly is the note
    for (const q of [p - 24, p - 19, p - 12]) {
      if (q < minPitch) continue
      const g = fund(t, q, maxLen)
      if (g.rise >= CROSS_RISE && g.level >= f.level - 20) { p = q; f = g; break }
    }
    // an open string left ringing (a finger lifted off it) is not a pluck; a semitone away
    // is the spectrum's resolution, not a new note (YIN reads a lone string exactly)
    if (opens.has(p) || Math.abs(p - old) <= 1) return null
    if (p === old + 12 && fund(t, old, maxLen).level >= f.level - 30) return null
    // the new note must sound about as strongly as the one still ringing (take 9's A2: −47 dB
    // over D2's −71; a galop's stray partial in take 1: −70 under G#1's −51)
    if (f.level < fund(t, old, maxLen).level - 12) return null
    return p
  }

  const out: DetectedNote[] = []
  const pitchedNotes = notes.filter((n) => n.pitched)
  for (const n of notes) {
    if (!n.pitched) { out.push(n); continue }
    const nextPitch = pitchedNotes[pitchedNotes.indexOf(n) + 1]?.pitch
    let cur: DetectedNote = { ...n }
    // a pitch-change split: take the pitch that actually started there
    // (the windows after the split must stay inside the note: the next pluck is not this note)
    if (n.legato && n.duration >= 0.1) {
      const r = bestRise(n.start)
      if (r && r.rise >= CROSS_RISE && r.prominent) {
        const room = n.duration - 0.02
        const p = refine(n.start, r.p, room)
        let q = p !== cur.pitch ? plucked(n.start, p, cur.pitch, room) : null
        // the waveform's pitch stands unless its own fundamental is essentially absent
        // (D3 over a ringing D2: D2 60 dB under D3); a real F2 keeps its F2
        if (q !== null && fund(n.start, cur.pitch, room).level >= fund(n.start, q, room).level - 25) q = null
        // an open string ringing after a finger lifts is dropStringNoise's job; and a line
        // moves by an octave or less
        if (q !== null && (opens.has(cur.pitch) || Math.abs(q - cur.pitch) > 12)) q = null
        if (q !== null) cur = { ...cur, pitch: q }
      }
      // the split is found once the plain reading has settled (late by up to ~70 ms): the note
      // started where its own harmonics rose most
      const prev = out[out.length - 1]
      let tb = n.start, rb = riseOf(n.start, cur.pitch) ?? -Infinity
      for (let u = n.start - 0.1; u < n.start; u += hop) {
        const x = riseOf(u, cur.pitch)
        if (x !== null && x > rb && (!prev || u - prev.start > 0.08)) { rb = x; tb = u }
      }
      tb += PEAK_LEAD
      if (tb < n.start && rb >= CROSS_RISE) {
        if (prev?.pitched && prev.start + prev.duration > tb) prev.duration = tb - prev.start
        cur.start = tb
      }
    }
    // scan inside the note for a pluck on another string
    const end = n.start + n.duration
    let t = n.start + 0.15
    // (stop 0.15 s before the next attack: the hand getting ready for it is not a pluck)
    while (t < end - 0.15) {
      const r = bestRise(t)
      if (r && r.rise >= CROSS_RISE && r.prominent && r.p !== cur.pitch && Math.abs(r.p - cur.pitch) !== 12) {
        // the moment of the largest rise of that pitch (within 80 ms): the first frame over the
        // threshold is early, while the pluck is still entering the "after" window
        let tb = t, rb = r.rise
        for (let u = t + hop; u <= Math.min(t + 0.08, end - 0.12); u += hop) {
          const x = riseOf(u, r.p)
          if (x !== null && x > rb) { rb = x; tb = u }
        }
        // the rise peaks ~20 ms before the pluck (the Hann-weighted "after" window then holds
        // most of the new note); take 9's A2: peak 2.68 s, pluck 2.70 s
        const onset0 = tb + PEAK_LEAD
        const p = refine(onset0, r.p)
        const q = p !== cur.pitch && Math.abs(p - cur.pitch) !== 12 ? plucked(onset0, p, cur.pitch) : null
        // a bass line changes string by an octave or less; a far-off pitch is a touched
        // harmonic or fret noise (take 1's galop: G#1 → A#3)
        if (q !== null && Math.abs(q - cur.pitch) !== 12 && Math.abs(q - cur.pitch) <= 12 && (nextPitch === undefined || Math.abs(q - nextPitch) <= 12)) {
          // the exact start, from the new note's own short-window level, kept inside the note
          const onset = Math.min(end - 0.05, Math.max(cur.start + 0.05, startOf(onset0, q)))
          out.push({ ...cur, duration: onset - cur.start })
          cur = { ...cur, pitch: q, start: onset, duration: end - onset, legato: false, rise: rb }
          t = tb + 0.1
          continue
        }
      }
      t += hop
    }
    cur.duration = end - cur.start
    // a pitch-change split that only repeats the note just found: one note
    const last = out[out.length - 1]
    if (cur.legato && last?.pitched && last.pitch === cur.pitch && Math.abs(last.start + last.duration - cur.start) < 0.02) {
      last.duration = end - last.start
      continue
    }
    out.push(cur)
  }
  return out
}

/**
 * Fast re-plucks of the same pitch (a galop: 3 quick notes on one fret) barely change
 * the overall loudness, so the main attack detector (30 ms window) misses some. Inside
 * each note, loudness is measured over exactly one period of that note every 5 ms (no
 * flicker at that window), and a dip followed by a fresh rise of `dipDb` starts a new note.
 */
function splitReplucks(notes: DetectedNote[], band: Float32Array, sr: number, a4: number, dipDb: number): DetectedNote[] {
  const out: DetectedNote[] = []
  const hop = Math.round(0.005 * sr)
  for (const n of notes) {
    if (!n.pitched || n.duration < 0.12) { out.push(n); continue }
    const period = Math.round(sr / (a4 * Math.pow(2, (n.pitch - 69) / 12)))
    const t0 = Math.floor((n.start + 0.04) * sr), t1 = Math.floor((n.start + n.duration - 0.04) * sr)
    const lv: number[] = []
    for (let e = t0; e + hop <= t1; e += hop) {
      let q = 0
      for (let i = Math.max(0, e - period); i < e; i++) q += band[i] * band[i]
      lv.push(toDb(Math.sqrt(q / period)))
    }
    const cuts: { t: number; rise: number }[] = []
    const noteEnd = n.start + n.duration
    for (let k = 1; k + 1 < lv.length; k++) {
      // a local minimum (the finger damping the string)…
      if (!(lv[k] <= lv[k - 1] && lv[k] < lv[k + 1])) continue
      let before = -120
      for (let b = 1; b <= 6 && k - b >= 0; b++) before = Math.max(before, lv[k - b])
      let after = -120
      for (let f = 1; f <= 8 && k + f < lv.length; f++) after = Math.max(after, lv[k + f])
      // …at least dipDb under the level just before, then a fresh rise of 2.5 dB or more
      if (before - lv[k] < dipDb || after - lv[k] < 2.5) continue
      const t = n.start + 0.04 + (k * hop) / sr
      const lastCut = cuts.length ? cuts[cuts.length - 1].t : n.start
      if (t - lastCut < MIN_GAP || noteEnd - t < MIN_GAP) continue
      cuts.push({ t, rise: after - lv[k] })
    }
    if (!cuts.length) { out.push(n); continue }
    let s = n.start, r = n.rise
    for (const c of cuts) {
      out.push({ ...n, start: s, duration: c.t - s, rise: r, legato: s === n.start ? n.legato : false })
      s = c.t; r = c.rise
    }
    out.push({ ...n, start: s, duration: n.start + n.duration - s, rise: r, legato: false })
  }
  return out
}

/**
 * Removes sounds that are not played notes, learned from the creator's takes:
 * - a ringing open string touched or muted shortly after its pluck: same open pitch again
 *   within 0.2 s with a clearly weaker attack (merged into the first note);
 * - an open string brushed by the plucking finger on its way to another string: shorter
 *   than 0.13 s before a different note and much quieter than it;
 * - faint ghosts: much quieter than both neighbours.
 * Repeated fretted notes (fast galops) are kept: only open strings ring on their own.
 * Pitches are in the detector's space (A4 = 440 after reference correction), like `openPitches`.
 */
export function dropStringNoise(notes: DetectedNote[], openPitches: number[]): DetectedNote[] {
  const open = new Set(openPitches)
  const out: DetectedNote[] = []
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]
    if (!n.pitched) { out.push(n); continue }
    const prev = out[out.length - 1]
    const next = notes.slice(i + 1).find((m) => m.pitched)
    const rise = n.rise ?? 99
    if (open.has(n.pitch) && prev?.pitched && prev.pitch === n.pitch && n.start - prev.start < 0.2 &&
        rise < 10 && (prev.rise ?? 0) >= rise + 3) {
      prev.duration = Math.max(prev.duration, n.start + n.duration - prev.start)
      continue
    }
    if (open.has(n.pitch) && next && next.pitch !== n.pitch && next.start - n.start < 0.13 && n.amplitude < 0.75 * next.amplitude) continue
    // a finger lifted off a fretted note lets the open string ring until the next pluck:
    // a pitch change (no attack) onto an open string, shortly before the next attack
    if (n.legato && open.has(n.pitch) && next && next.start - n.start < 0.13) continue
    if (prev?.pitched && next && n.amplitude < 0.5 * prev.amplitude && n.amplitude < 0.5 * next.amplitude) continue
    out.push(n)
  }
  return out
}

/**
 * Attacks the waveform could not pitch take the pitch of a model note starting
 * close to them; the rest are dropped (fret noise, muted strings).
 */
export function fillFromModel(notes: DetectedNote[], model: RawNote[], window = 0.07): RawNote[] {
  const out: RawNote[] = []
  for (const n of notes) {
    if (n.pitched) { out.push(n); continue }
    let best: RawNote | null = null
    for (const m of model) {
      if (Math.abs(m.start - n.start) <= window && (!best || Math.abs(m.start - n.start) < Math.abs(best.start - n.start))) best = m
    }
    if (best) out.push({ pitch: best.pitch, start: n.start, duration: n.duration, amplitude: n.amplitude })
  }
  return out.map(({ pitch, start, duration, amplitude }) => ({ pitch, start, duration, amplitude }))
}
