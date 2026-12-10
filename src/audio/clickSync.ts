/**
 * Finds where bar 1 really starts in an in-app recording, using the metronome click
 * that leaked into the microphone.
 *
 * The recorder knows when it scheduled each click, but not the round-trip latency
 * (speaker output + microphone input). Browsers under-report it: a Windows PC measured
 * 0.32 s while reporting a few tens of ms, which put every note two 16ths early in the
 * tab. When the click is audible in the take, its exact position is the grid: the
 * player played to the click they heard, and the mic recorded that same click.
 *
 * The accent (3.2 kHz, beat 1) and the other beats (2.6 kHz) are told apart, so the
 * result cannot be off by a beat.
 */

export interface ClickSyncSetup {
  bpm: number
  beatsPerBar: number
  /** seconds of audio kept before the scheduled bar 1 (the recorder's lead-in) */
  lead: number
  /** count-in bars played before bar 1 (their clicks may also reach the take) */
  countInBars: number
  accentHz?: number
  beatHz?: number
  /** largest round-trip latency to consider, seconds */
  maxLatency?: number
}

export interface ClickSync {
  /** seconds into the take where bar 1, beat 1 is heard */
  origin: number
  /** measured round-trip latency, seconds */
  latency: number
  /** how far the clicks stand above the background, dB (median over the beats) */
  contrastDb: number
}

const STEP = 0.001
const WIN = 0.006

/** Energy (dB) of one frequency in short windows every STEP seconds (Goertzel-style). */
function toneEnvelope(pcm: Float32Array, sr: number, hz: number): Float32Array {
  const step = Math.max(1, Math.round(STEP * sr))
  const win = Math.max(8, Math.round(WIN * sr))
  const n = Math.max(0, Math.floor((pcm.length - win) / step))
  const out = new Float32Array(n)
  const w = (2 * Math.PI * hz) / sr
  const c = new Float32Array(win), s = new Float32Array(win)
  for (let i = 0; i < win; i++) { c[i] = Math.cos(w * i); s[i] = Math.sin(w * i) }
  for (let k = 0; k < n; k++) {
    let re = 0, im = 0
    const o = k * step
    for (let i = 0; i < win; i++) { re += pcm[o + i] * c[i]; im += pcm[o + i] * s[i] }
    out[k] = 10 * Math.log10((re * re + im * im) / win + 1e-12)
  }
  return out
}

function median(v: number[]) {
  const s = [...v].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : -120
}

export function findClickSync(pcm: Float32Array, sr: number, o: ClickSyncSetup): ClickSync | null {
  const accent = toneEnvelope(pcm, sr, o.accentHz ?? 3200)
  const other = toneEnvelope(pcm, sr, o.beatHz ?? 2600)
  if (accent.length < 10) return null
  const beat = 60 / o.bpm
  const dur = accent.length * STEP
  const maxLat = o.maxLatency ?? 0.8
  const bgA = median(Array.from(accent)), bgO = median(Array.from(other))
  // Peak within ±3 ms of a time (onset smear), relative to background.
  const at = (env: Float32Array, bg: number, t: number) => {
    const i = Math.round(t / STEP)
    let m = -120
    for (let j = i - 3; j <= i + 3; j++) if (j >= 0 && j < env.length) m = Math.max(m, env[j])
    return m - bg
  }
  const firstBeat = -o.countInBars * o.beatsPerBar
  let best: { lat: number; score: number } | null = null
  for (let lat = 0; lat <= maxLat; lat += STEP) {
    let score = 0, count = 0
    for (let k = firstBeat; ; k++) {
      const t = o.lead + lat + k * beat
      if (t < 0) continue
      if (t > dur - 0.01) break
      const isAccent = ((k % o.beatsPerBar) + o.beatsPerBar) % o.beatsPerBar === 0
      // Right tone at the right beat counts for; the other tone at that beat counts against.
      score += isAccent ? at(accent, bgA, t) - 0.5 * at(other, bgO, t) : at(other, bgO, t) - 0.5 * at(accent, bgA, t)
      count++
    }
    if (count >= 4 && (!best || score / count > best.score)) best = { lat, score: score / count }
  }
  if (!best) return null
  // Confirm: the clicks must clearly stand out on most beats.
  const contrasts: number[] = []
  for (let k = firstBeat; ; k++) {
    const t = o.lead + best.lat + k * beat
    if (t < 0) continue
    if (t > dur - 0.01) break
    const isAccent = ((k % o.beatsPerBar) + o.beatsPerBar) % o.beatsPerBar === 0
    contrasts.push(isAccent ? at(accent, bgA, t) : at(other, bgO, t))
  }
  const contrastDb = median(contrasts)
  if (contrastDb < 10) return null
  return { origin: o.lead + best.lat, latency: best.lat, contrastDb }
}
