/**
 * Live pitch detection for the tuner (YIN algorithm). Handles low bass notes
 * (a 4096-sample window at 48 kHz covers down to ~30 Hz).
 */

export interface PitchReading {
  hz: number
  /** 0..1, how periodic the signal is (higher = clearer note) */
  clarity: number
}

export function detectPitch(buf: Float32Array, sampleRate: number, minHz = 30, maxHz = 1500, threshold = 0.15): PitchReading | null {
  const maxLag = Math.min(Math.floor(sampleRate / minHz), Math.floor(buf.length / 2))
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz))
  if (maxLag <= minLag) return null

  // Difference function d(tau), then cumulative mean normalized difference.
  const W = buf.length - maxLag
  const d = new Float32Array(maxLag + 1)
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0
    for (let i = 0; i < W; i++) {
      const x = buf[i] - buf[i + tau]
      sum += x * x
    }
    d[tau] = sum
  }
  const cmnd = new Float32Array(maxLag + 1)
  cmnd[0] = 1
  let running = 0
  for (let tau = 1; tau <= maxLag; tau++) {
    running += d[tau]
    cmnd[tau] = running > 0 ? (d[tau] * tau) / running : 1
  }

  // First dip below the threshold (then walk to its local minimum).
  let tau = -1
  for (let t = minLag; t <= maxLag; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 <= maxLag && cmnd[t + 1] < cmnd[t]) t++
      tau = t
      break
    }
  }
  if (tau < 0) return null

  // Parabolic interpolation for sub-sample accuracy.
  const a = cmnd[tau - 1] ?? cmnd[tau]
  const b = cmnd[tau]
  const c = cmnd[tau + 1] ?? cmnd[tau]
  const denom = a + c - 2 * b
  const shift = denom !== 0 ? (a - c) / (2 * denom) : 0
  return { hz: sampleRate / (tau + shift), clarity: 1 - b }
}

/** Nearest note and how far off it is, against a reference pitch for A4. */
export function hzToNote(hz: number, a4 = 440): { midi: number; cents: number } {
  const exact = 69 + 12 * Math.log2(hz / a4)
  const midi = Math.round(exact)
  return { midi, cents: Math.round((exact - midi) * 100) }
}

/** Cents between a reference pitch and the 440 Hz standard (432 Hz → −32). */
export const referenceCents = (a4: number) => Math.round(1200 * Math.log2(a4 / 440))
