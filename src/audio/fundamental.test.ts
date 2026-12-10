import { describe, expect, it } from 'vitest'
import { correctFundamentals } from './fundamental'
import type { RawNote } from './notes'

const SR = 22050
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12)

/** Notes as a laptop mic hears a bass: harmonics 2..5 only, no fundamental at all. */
function take(notes: { midi: number; start: number; dur: number; harmonics?: number[] }[], seconds: number): Float32Array {
  const pcm = new Float32Array(Math.ceil(seconds * SR))
  for (const n of notes) {
    const f = hz(n.midi)
    const hs = n.harmonics ?? [2, 3, 4, 5]
    const a = Math.floor(n.start * SR)
    const b = Math.min(pcm.length, Math.floor((n.start + n.dur) * SR))
    for (let i = a; i < b; i++) {
      const t = (i - a) / SR
      let v = 0
      for (const h of hs) v += Math.sin(2 * Math.PI * f * h * t) / h
      pcm[i] += 0.1 * v * Math.exp(-t * 3)
    }
  }
  return pcm
}

const note = (pitch: number, start: number, duration = 0.25): RawNote => ({ pitch, start, duration, amplitude: 0.5 })
// D-standard bass (D1 = 26 … F2 + 20 frets)
const BASS = { minPitch: 26, maxPitch: 61 }

describe('missing-fundamental correction', () => {
  it('moves overtones reported by the model down to the played note', () => {
    // played: D1, B1, C2, G#1; the model heard two octaves / octave + fifth above
    const pcm = take(
      [{ midi: 26, start: 0.1, dur: 0.5 }, { midi: 35, start: 0.7, dur: 0.25 }, { midi: 36, start: 1.0, dur: 0.25 }, { midi: 32, start: 1.3, dur: 0.25 }],
      1.8,
    )
    const heard = [note(26 + 24, 0.1, 0.5), note(35 + 19, 0.7), note(36 + 19, 1.0), note(32 + 24, 1.3)]
    const { notes, corrected } = correctFundamentals(heard, { pcm, sampleRate: SR }, BASS)
    expect(notes.map((n) => n.pitch)).toEqual([26, 35, 36, 32])
    expect(corrected).toBe(4)
  })

  it('keeps notes the model already got right, including high ones', () => {
    const pcm = take([{ midi: 41, start: 0.1, dur: 0.3, harmonics: [1, 2, 3] }, { midi: 55, start: 0.5, dur: 0.3, harmonics: [1, 2] }], 1)
    const { notes, corrected } = correctFundamentals([note(41, 0.1, 0.3), note(55, 0.5, 0.3)], { pcm, sampleRate: SR }, BASS)
    expect(notes.map((n) => n.pitch)).toEqual([41, 55])
    expect(corrected).toBe(0)
  })

  it('does not move a note below the lowest string', () => {
    // E-standard bass (E1 = 28): a C1 reading is out of range, keep what the model said
    const pcm = take([{ midi: 24, start: 0.1, dur: 0.4 }], 0.7)
    const { notes } = correctFundamentals([note(48, 0.1, 0.4)], { pcm, sampleRate: SR }, { minPitch: 28, maxPitch: 63 })
    expect(notes[0].pitch).toBe(48)
  })

  it('leaves notes alone where the audio is silent or not periodic', () => {
    const pcm = new Float32Array(SR)
    for (let i = 0; i < pcm.length; i++) pcm[i] = (Math.random() - 0.5) * 0.05
    const { notes } = correctFundamentals([note(50, 0.2)], { pcm, sampleRate: SR }, BASS)
    expect(notes[0].pitch).toBe(50)
  })
})
