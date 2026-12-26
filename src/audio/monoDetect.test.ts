import { describe, expect, it } from 'vitest'
import { detectMonoNotes, dropStringNoise, type DetectedNote } from './monoDetect'

describe('long takes played almost non-stop', () => {
  it('finds the notes when far less than 10 % of the take is silence', () => {
    // 1 s of quiet hum, then 60 s of plucked D2 / G2 eighths at 120 BPM with no gaps
    // (the creator's 3-minute take: the quietest 10 % was playing, and only 1 note came out).
    const sr = 22050, lead = 1, plucks = 240, step = 0.25
    const pcm = new Float32Array(Math.round((lead + plucks * step + 0.5) * sr))
    for (let i = 0; i < pcm.length; i++) pcm[i] = 0.0005 * Math.sin(2 * Math.PI * 50 * i / sr)
    for (let k = 0; k < plucks; k++) {
      const hz = k % 2 ? 98 * 432 / 440 : 73.42 * 432 / 440
      const s0 = Math.round((lead + k * step) * sr)
      for (let i = 0; i < step * sr; i++) {
        const t = i / sr, a = 0.4 * Math.exp(-t * 6)
        pcm[s0 + i] += a * (Math.sin(2 * Math.PI * hz * t) + 0.5 * Math.sin(4 * Math.PI * hz * t))
      }
    }
    const notes = detectMonoNotes(pcm, sr, { minPitch: 26, maxPitch: 61, a4: 432, riseDb: 5, openPitches: [41, 36, 31, 26] })
      .filter((n) => n.pitched)
    expect(notes.length).toBeGreaterThanOrEqual(plucks * 0.95)
    expect(notes.length).toBeLessThanOrEqual(plucks * 1.05)
    expect(notes.slice(0, 4).map((n) => n.pitch)).toEqual([38, 43, 38, 43])
    expect(notes.slice(-4).map((n) => n.pitch)).toEqual([38, 43, 38, 43])
    // no drift: the last attack is where it was played (frames are 221 samples, not 10 ms)
    expect(Math.abs(notes[notes.length - 1].start - (lead + (plucks - 1) * step))).toBeLessThan(0.03)
  }, 60000) // a 61 s take takes ~5 s to analyse: no margin under the 5 s default on a busy machine
})

const OPEN = [41, 36, 31, 26] // D standard bass: F2 C2 G1 D1
const note = (start: number, pitch: number, o: Partial<DetectedNote> = {}): DetectedNote =>
  ({ pitch, start, duration: 0.2, amplitude: 0.85, pitched: true, rise: 12, ...o })

describe('string noise (from the creator\'s takes)', () => {
  it('drops the open string that rings when a finger lifts off before the next pluck', () => {
    // C2 on G-string 5, finger lifts → open G rings (pitch change, no attack) → F2
    const out = dropStringNoise([note(5.16, 36), note(5.26, 31, { legato: true, rise: 0 }), note(5.38, 41)], OPEN)
    expect(out.map((n) => n.pitch)).toEqual([36, 41])
  })

  it('merges a ringing open string that is touched again right after its pluck', () => {
    const out = dropStringNoise([note(3.14, 31, { rise: 12.5 }), note(3.31, 31, { rise: 6.2 }), note(3.39, 32)], OPEN)
    expect(out.map((n) => [n.start, n.pitch])).toEqual([[3.14, 31], [3.39, 32]])
  })

  it('drops an open string brushed on the way to another string', () => {
    const out = dropStringNoise([note(5.0, 35), note(5.30, 31, { amplitude: 0.57 }), note(5.38, 41, { amplitude: 0.88 })], OPEN)
    expect(out.map((n) => n.pitch)).toEqual([35, 41])
  })

  it('keeps a fast galop on a fretted note and real open notes', () => {
    const galop = [3.40, 3.66, 3.79, 3.87, 4.15].map((t) => note(t, 32, { rise: 5 }))
    const out = dropStringNoise([note(3.1, 31), ...galop, note(4.36, 35), note(4.6, 31)], OPEN)
    expect(out.length).toBe(8)
  })
})
