import { describe, expect, it } from 'vitest'
import type { RawNote } from './notes'
import { makeWarp, mapTempo, tempoSections, trackBeats } from './tempoMap'

/** Quarter-note attacks (plus 8ths on every other beat) following a tempo per bar. */
function play(barBpm: number[], jitter = 0.008, start = 0.5): RawNote[] {
  const notes: RawNote[] = []
  let t = start, k = 0
  barBpm.forEach((bpm) => {
    const beat = 60 / bpm
    for (let b = 0; b < 4; b++) {
      const j = ((k++ * 7) % 5 - 2) * (jitter / 2)
      notes.push({ pitch: 40, start: t + j, duration: beat * 0.9, amplitude: 0.8 })
      if (b % 2 === 1) notes.push({ pitch: 43, start: t + beat / 2 + j, duration: beat * 0.4, amplitude: 0.6 })
      t += beat
    }
  })
  return notes
}

describe('tempo map', () => {
  it('follows a sudden tempo change and marks it at the right bar', () => {
    const notes = play([100, 100, 100, 100, 130, 130, 130, 130])
    const m = mapTempo(notes, { bpm: 112, origin: 0.5, beatsPerBar: 4 })
    expect(Math.abs(m.bpm - 100)).toBeLessThanOrEqual(2)
    expect(m.changes.length).toBe(1)
    expect(m.changes[0].bar).toBe(4)
    expect(Math.abs(m.changes[0].bpm - 130)).toBeLessThanOrEqual(2)
    // every attack lands on its beat (quarters and 8ths) in musical time
    const pos = notes.map((n) => m.warp(n.start))
    expect(pos.every((p) => Math.abs(p * 2 - Math.round(p * 2)) < 0.12)).toBe(true)
  })

  it('keeps a steady take at one tempo despite human wobble (±5 % bar to bar)', () => {
    const m = mapTempo(play([128, 122, 132, 125, 130, 124, 129, 126]), { bpm: 128, origin: 0.5, beatsPerBar: 4 })
    expect(m.changes).toEqual([])
    expect(Math.abs(m.bpm - 127)).toBeLessThanOrEqual(2)
  })

  it('marks a gradual speed-up in steps, always faster', () => {
    const m = mapTempo(play([100, 104, 108, 112, 116, 120, 124, 128]), { bpm: 112, origin: 0.5, beatsPerBar: 4 })
    expect(m.changes.length).toBeGreaterThanOrEqual(2)
    const all = [m.bpm, ...m.changes.map((c) => c.bpm)]
    expect(all.every((b, i) => i === 0 || b > all[i - 1])).toBe(true)
  })

  it('does not flip to double or half speed', () => {
    const notes = play([120, 120, 120, 120])
    const beats = trackBeats(notes, { bpm: 120 })
    const gaps = beats.slice(1).map((b, i) => b - beats[i])
    expect(gaps.every((g) => g > 0.4 && g < 0.6)).toBe(true)
  })
})

describe('tempo sections', () => {
  it('ignores bars without playing (count-in bar, final ringing note)', () => {
    expect(tempoSections([129, 129.4, 132.2, 126.3, 122.1, 128.7, 126.3, 115.7], 0.06, [1, 9, 8, 7, 9, 8, 8, 1]).length).toBe(1)
  })

  it('warps linearly between beats', () => {
    const w = makeWarp([0, 0.5, 1, 1.4, 1.8], 1)
    expect(w(0.5)).toBeCloseTo(0)
    expect(w(1.2)).toBeCloseTo(1.5)
  })
})
