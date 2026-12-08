import { describe, expect, it } from 'vitest'
import { detectPitch, hzToNote, referenceCents } from './pitch'
import { midiToNoteName, noteNameToMidi } from '../core/model/tunings'

/** A bass-like tone: fundamental plus strong harmonics. */
function tone(hz: number, sr = 48000, n = 4096) {
  const b = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    b[i] = 0.5 * Math.sin(2 * Math.PI * hz * t) + 0.35 * Math.sin(4 * Math.PI * hz * t) + 0.2 * Math.sin(6 * Math.PI * hz * t)
  }
  return b
}

const hzOf = (midi: number, a4 = 440) => a4 * Math.pow(2, (midi - 69) / 12)

describe('tuner pitch detection', () => {
  it.each(['D1', 'G1', 'C2', 'F2', 'D2', 'A3', 'D4'])('detects %s', (name) => {
    const midi = noteNameToMidi(name)
    const r = detectPitch(tone(hzOf(midi)), 48000)!
    expect(hzToNote(r.hz).midi).toBe(midi)
    expect(Math.abs(hzToNote(r.hz).cents)).toBeLessThanOrEqual(3)
  })

  it('reads an A=432 instrument as in tune when the reference is 432', () => {
    const d1At432 = hzOf(noteNameToMidi('D1'), 432)
    const r = detectPitch(tone(d1At432), 48000)!
    expect(hzToNote(r.hz, 440).cents).toBeLessThan(-25) // flat against standard pitch
    const at432 = hzToNote(r.hz, 432)
    expect(midiToNoteName(at432.midi)).toBe('D1')
    expect(Math.abs(at432.cents)).toBeLessThanOrEqual(3)
    expect(referenceCents(432)).toBe(-32)
  })

  it('returns nothing for noise', () => {
    let s = 7
    const noise = new Float32Array(4096).map(() => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5)
    expect(detectPitch(noise, 48000)).toBeNull()
  })
})
