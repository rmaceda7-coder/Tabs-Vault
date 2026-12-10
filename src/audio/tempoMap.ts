import type { RawNote } from './notes'

/**
 * Tempo map: follows the beat through a take whose tempo moves (sections at different
 * tempos, speed-ups, a player drifting), instead of assuming one tempo.
 *
 * 1. trackBeats: best path (dynamic programming) over beat times. A beat earns points for
 *    a note attack on it (and half as much for one half-way to the previous beat, i.e. the
 *    8ths); changing the beat length costs a little per 1 % of change, and straying far
 *    from the overall tempo costs a little too, so the path follows real tempo changes but
 *    not every wobble, and cannot flip to double or half speed.
 * 2. makeWarp: maps a time to its musical position (beats, interpolated between tracked
 *    beats), so the tab can be quantized in beats whatever the tempo does.
 * 3. tempoSections: the tempo of each bar, written as a marking only where it clearly
 *    changes (> 4 %, confirmed by the next bar). Steady playing stays one tempo.
 */

const RES = 0.005 // seconds per DP step
const STEP = 1.01 // beat-length candidates 1 % apart
const RATIO_MIN = 0.7
const RATIO_MAX = 1.45

export interface TrackOptions {
  /** overall tempo (from the click or a tempo estimate) */
  bpm: number
  /** a known first downbeat (the click's bar 1): the track starts there */
  anchor?: number
  /** cost per 1 % change of the beat length between two beats */
  changeCost?: number
  /** cost per beat for each 1 % away from the overall tempo */
  driftCost?: number
}

/** Beat times (s), covering the notes. */
export function trackBeats(notes: RawNote[], o: TrackOptions): number[] {
  const p0 = 60 / o.bpm
  if (notes.length < 4) return regularBeats(notes, p0, o.anchor)
  const first = Math.min(...notes.map((n) => n.start))
  const last = Math.max(...notes.map((n) => n.start))
  const L = Math.ceil((last + p0 * 2) / RES) + 1
  // onset strength: each attack as a small bump (±15 ms), weighted by loudness
  const env = new Float32Array(L)
  for (const n of notes) {
    const c = Math.round(n.start / RES)
    for (let d = -4; d <= 4; d++) if (c + d >= 0 && c + d < L) env[c + d] += (0.5 + n.amplitude) * Math.exp(-(d * d) / 4.5)
  }
  const periods: number[] = []
  for (let r = RATIO_MIN; r <= RATIO_MAX; r *= STEP) periods.push(p0 * r)
  const P = periods.length
  const k0 = periods.reduce((bi, p, i) => (Math.abs(p - p0) < Math.abs(periods[bi] - p0) ? i : bi), 0)
  const change = o.changeCost ?? 0.04
  const drift = o.driftCost ?? 0.004
  const score = new Float32Array(L * P).fill(-Infinity)
  const from = new Int32Array(L * P).fill(-1)
  // chains may start near the first note (or exactly at the anchor)
  const startLo = o.anchor !== undefined ? Math.round((o.anchor - 0.04) / RES) : Math.round((first - p0 * 1.2) / RES)
  const startHi = o.anchor !== undefined ? Math.round((o.anchor + 0.04) / RES) : Math.round((first + p0 * 0.3) / RES)
  for (let t = 0; t < L; t++) {
    for (let k = 0; k < P; k++) {
      const pb = Math.round(periods[k] / RES)
      const half = t - Math.round(pb / 2)
      const gain = env[t] + (half >= 0 ? 0.5 * env[half] : 0) - drift * Math.abs(k - k0)
      let best = t >= startLo && t <= startHi && (o.anchor === undefined || Math.abs(k - k0) <= 2) ? gain : -Infinity
      let arg = -1
      const tp = t - pb
      if (tp >= 0) {
        const row = tp * P
        for (let kk = 0; kk < P; kk++) {
          const v = score[row + kk]
          if (v === -Infinity) continue
          const c = v + gain - change * Math.abs(k - kk)
          if (c > best) { best = c; arg = row + kk }
        }
      }
      score[t * P + k] = best
      from[t * P + k] = arg
    }
  }
  // best final beat: at or after the last note (within one beat)
  let end = -1, endScore = -Infinity
  for (let t = Math.round(last / RES); t < L; t++) {
    for (let k = 0; k < P; k++) {
      const v = score[t * P + k]
      if (v > endScore && t * RES <= last + periods[k]) { endScore = v; end = t * P + k }
    }
  }
  if (end < 0) return regularBeats(notes, p0, o.anchor)
  const beats: number[] = []
  for (let s = end; s >= 0; s = from[s]) beats.push(Math.floor(s / P) * RES)
  beats.reverse()
  // extend one beat either side, at the local beat length
  const b0 = beats[1] - beats[0] || p0
  const bn = beats[beats.length - 1] - beats[beats.length - 2] || p0
  beats.unshift(beats[0] - b0)
  beats.push(beats[beats.length - 1] + bn, beats[beats.length - 1] + 2 * bn)
  return beats
}

function regularBeats(notes: RawNote[], p0: number, anchor?: number): number[] {
  const first = anchor ?? (notes.length ? Math.min(...notes.map((n) => n.start)) : 0)
  const last = notes.length ? Math.max(...notes.map((n) => n.start + n.duration)) : first
  const out: number[] = []
  for (let t = first - p0; t <= last + 2 * p0; t += p0) out.push(t)
  return out
}

/**
 * Musical position of a time, in beats from `downbeat` (a beat index into `beats`),
 * linear between tracked beats and extrapolated at the edges.
 */
export function makeWarp(beats: number[], downbeat: number): (t: number) => number {
  return (t: number) => {
    let i = 0
    while (i + 2 < beats.length && beats[i + 1] <= t) i++
    const span = beats[i + 1] - beats[i]
    return i - downbeat + (t - beats[i]) / span
  }
}

/** Tempo of each bar (from `downbeat`), in BPM. */
export function barTempos(beats: number[], downbeat: number, beatsPerBar: number): number[] {
  const out: number[] = []
  for (let b = downbeat; b + beatsPerBar < beats.length; b += beatsPerBar) out.push((60 * beatsPerBar) / (beats[b + beatsPerBar] - beats[b]))
  return out
}

/**
 * Where the written tempo changes. Bars with fewer than 2 attacks (an empty count-in bar,
 * a final ringing note) say nothing about the tempo and are skipped. A new marking starts
 * when a measured bar differs from the current section's average by more than `threshold`
 * (6 %) and the next measured bar agrees (same direction, > 4.5 %). Real players wobble
 * ±5 % bar to bar around a steady tempo (the creator's takes: 122–132 at 128), which must
 * not add markings. Each section's tempo is the average of its measured bars.
 */
export function tempoSections(tempos: number[], threshold = 0.06, counts?: number[]): { bar: number; bpm: number }[] {
  const measured = tempos.map((t, k) => ({ k, t })).filter(({ k }) => !counts || counts[k] >= 2)
  if (!measured.length) return tempos.length ? [{ bar: 0, bpm: Math.round(tempos[0]) }] : []
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
  const starts = [0]
  let section = [measured[0].t]
  for (let i = 1; i < measured.length; i++) {
    const current = mean(section)
    const d = (measured[i].t - current) / current
    const nx = measured[i + 1] ? (measured[i + 1].t - current) / current : d
    if (Math.abs(d) > threshold && Math.sign(nx) === Math.sign(d) && Math.abs(nx) > threshold * 0.75) {
      starts.push(i)
      section = [measured[i].t]
    } else section.push(measured[i].t)
  }
  return starts.map((si, j) => {
    const end = j + 1 < starts.length ? starts[j + 1] : measured.length
    return { bar: j === 0 ? 0 : measured[si].k, bpm: Math.round(mean(measured.slice(si, end).map((m) => m.t))) }
  })
}

export interface TempoMap {
  /** tempo of the first section (the song tempo) */
  bpm: number
  /** later tempo markings (bar index > 0) */
  changes: { bar: number; bpm: number }[]
  /** musical position (beats from bar 1) of a time */
  warp: (t: number) => number
}

/** Tracks the beat from bar 1 at `origin` and returns the warp and the tempo markings. */
export function mapTempo(notes: RawNote[], o: { bpm: number; origin: number; beatsPerBar: number }): TempoMap {
  const beats = trackBeats(notes, { bpm: o.bpm, anchor: o.origin })
  const db = beats.reduce((bi, b, i) => (Math.abs(b - o.origin) < Math.abs(beats[bi] - o.origin) ? i : bi), 0)
  const warp = makeWarp(beats, db)
  const tempos = barTempos(beats, db, o.beatsPerBar)
  // attacks per bar: bars without playing do not decide the tempo
  const counts = tempos.map(() => 0)
  for (const n of notes) {
    const bar = Math.floor(warp(n.start) / o.beatsPerBar + 1e-6)
    if (bar >= 0 && bar < counts.length) counts[bar]++
  }
  const sections = tempoSections(tempos, 0.06, counts)
  return { bpm: sections[0]?.bpm ?? Math.round(o.bpm), changes: sections.slice(1), warp }
}
