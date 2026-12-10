import { describe, expect, it } from 'vitest'
import { findClickSync } from './clickSync'

const SR = 48000

/** A take as the recorder keeps it: `lead` s before bar 1, clicks heard `latency` s late, over a bass note. */
function take(o: { bpm: number; latency: number; lead: number; seconds: number; clicks: boolean; countInBars?: number }) {
  const pcm = new Float32Array(Math.round(o.seconds * SR))
  // a loud low note the whole time (41 Hz + harmonics) and a little noise
  for (let i = 0; i < pcm.length; i++) {
    const t = i / SR
    pcm[i] = 0.4 * Math.sin(2 * Math.PI * 41.2 * t) + 0.2 * Math.sin(2 * Math.PI * 82.4 * t) + (Math.random() - 0.5) * 0.004
  }
  if (o.clicks) {
    const beat = 60 / o.bpm
    for (let k = -(o.countInBars ?? 1) * 4; ; k++) {
      const start = o.lead + o.latency + k * beat
      if (start > o.seconds - 0.05) break
      if (start < 0) continue
      const hz = ((k % 4) + 4) % 4 === 0 ? 3200 : 2600
      for (let i = 0; i < 0.04 * SR; i++) {
        const j = Math.round(start * SR) + i
        if (j < pcm.length) pcm[j] += 0.05 * Math.exp(-i / (0.008 * SR)) * Math.sin((2 * Math.PI * hz * i) / SR)
      }
    }
  }
  return pcm
}

describe('bar 1 from the metronome click in the take', () => {
  for (const latency of [0.03, 0.32, 0.55]) {
    it(`finds a ${latency * 1000} ms round trip`, () => {
      const pcm = take({ bpm: 128, latency, lead: 0.1, seconds: 8, clicks: true })
      const r = findClickSync(pcm, SR, { bpm: 128, beatsPerBar: 4, lead: 0.1, countInBars: 1 })
      expect(r).not.toBeNull()
      expect(Math.abs(r!.latency - latency)).toBeLessThan(0.004)
      expect(Math.abs(r!.origin - (0.1 + latency))).toBeLessThan(0.004)
    })
  }

  it('is not fooled by a whole beat (accent vs other beats)', () => {
    // latency of exactly one beat + 0.1 s: the accented click is what fixes bar 1
    const beat = 60 / 128
    const pcm = take({ bpm: 128, latency: beat + 0.1, lead: 0.1, seconds: 8, clicks: true })
    const r = findClickSync(pcm, SR, { bpm: 128, beatsPerBar: 4, lead: 0.1, countInBars: 1 })
    expect(Math.abs(r!.latency - (beat + 0.1))).toBeLessThan(0.004)
  })

  it('returns null when the click was not recorded (headphones)', () => {
    const pcm = take({ bpm: 128, latency: 0.2, lead: 0.1, seconds: 8, clicks: false })
    expect(findClickSync(pcm, SR, { bpm: 128, beatsPerBar: 4, lead: 0.1, countInBars: 1 })).toBeNull()
  })
})
