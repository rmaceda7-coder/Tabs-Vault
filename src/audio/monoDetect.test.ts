import { describe, expect, it } from 'vitest'
import { dropStringNoise, type DetectedNote } from './monoDetect'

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
