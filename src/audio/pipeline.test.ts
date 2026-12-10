import { describe, expect, it } from 'vitest'
import * as alphaTab from '@coderline/alphatab'
import { cleanupNotes, estimateGridOffset, estimateTempo, quantize, type RawNote } from './notes'
import { assignFrets } from './fretting'
import { songToTex, splitDuration } from './toTex'

const GUITAR = [64, 59, 55, 50, 45, 40] // E4 B3 G3 D3 A2 E2
const BASS4 = [43, 38, 33, 28] // G2 D2 A1 E1

/** Deterministic pseudo-random jitter. */
function rng(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
}

/** A played line: pitches on 16th-note slots at a tempo, with human timing jitter. */
function perform(line: [slot: number, pitch: number, slots: number][], bpm: number, startAt = 0.37, jitter = 0.012): RawNote[] {
  const r = rng(42)
  const s16 = 60 / bpm / 4
  return line.map(([slot, pitch, len]) => ({
    pitch,
    start: startAt + slot * s16 + (r() - 0.5) * 2 * jitter,
    duration: len * s16 * 0.9,
    amplitude: 0.5 + r() * 0.4,
  }))
}

function parseTex(tex: string) {
  const imp = new alphaTab.importer.AlphaTexImporter()
  imp.initFromString(tex, new alphaTab.Settings())
  return imp.readScore()
}

const mono = { minPitch: 28, maxPitch: 88, minAmplitude: 0.2, minDuration: 0.04, monophonic: true }

describe('note cleanup', () => {
  it('drops quiet blips, out-of-range notes, and keeps one note per attack in single-note mode', () => {
    const notes: RawNote[] = [
      { pitch: 45, start: 0, duration: 0.4, amplitude: 0.8 },
      { pitch: 57, start: 0.01, duration: 0.3, amplitude: 0.4 }, // octave harmonic, same attack
      { pitch: 50, start: 0.5, duration: 0.02, amplitude: 0.9 }, // too short
      { pitch: 52, start: 0.7, duration: 0.3, amplitude: 0.1 }, // too quiet
      { pitch: 110, start: 0.9, duration: 0.3, amplitude: 0.9 }, // metronome click range
      { pitch: 47, start: 1.0, duration: 0.3, amplitude: 0.7 },
    ]
    expect(cleanupNotes(notes, mono).map((n) => n.pitch)).toEqual([45, 47])
  })

  it('merges re-detections of one pluck but keeps a repeated note that starts near the end of the last', () => {
    // From a real take (E1 played twice in eighths at 99 bpm): the model's first note runs
    // 20 ms into the second pluck, and both plucks were also re-detected at their attacks.
    const notes: RawNote[] = [
      { pitch: 28, start: 5.262, duration: 0.36, amplitude: 0.58 },
      { pitch: 28, start: 5.297, duration: 0.186, amplitude: 0.38 }, // same attack
      { pitch: 28, start: 5.599, duration: 0.186, amplitude: 0.36 }, // second pluck
      { pitch: 28, start: 5.633, duration: 0.279, amplitude: 0.65 }, // same attack as the second
      { pitch: 28, start: 5.7, duration: 0.1, amplitude: 0.3 }, // well inside the second
    ]
    expect(cleanupNotes(notes, mono).map((n) => n.start)).toEqual([5.262, 5.599])
  })
})

describe('tempo and beat detection', () => {
  it.each([80, 100, 128, 150])('finds %i bpm from a played riff', (bpm) => {
    const line: [number, number, number][] = []
    for (let bar = 0; bar < 4; bar++) for (const [s, p] of [[0, 40], [2, 40], [4, 43], [6, 40], [8, 45], [10, 40], [12, 43], [14, 42]]) line.push([bar * 16 + s, p, 2])
    const est = estimateTempo(perform(line, bpm))!
    // Straight 8ths at 80 bpm are identical to quarters at 160: half / double is acceptable here
    // (the UI offers ½× / 2×, and in-app recording knows the tempo exactly).
    expect(Math.min(...[bpm, bpm * 2, bpm / 2].map((b) => Math.abs(est - b)))).toBeLessThanOrEqual(2)
  })

  it('finds the first downbeat', () => {
    const notes = perform([[0, 40, 4], [4, 43, 4], [8, 45, 4], [12, 40, 4], [16, 40, 4]], 120, 0.37)
    expect(estimateGridOffset(notes, 120, 4)).toBeCloseTo(0.37, 1)
  })
})

describe('fret choice', () => {
  it('plays open-string notes open and keeps a riff in one position', () => {
    // A minor pentatonic in 5th position: A3 C4 D4 E4 G4 A4
    const { positions } = assignFrets([[57], [60], [62], [64], [67], [69]], { tuning: GUITAR, maxFret: 24 })
    const frets = positions.map((p) => p[0].fret)
    expect(Math.max(...frets.filter((f) => f > 0)) - Math.min(...frets.filter((f) => f > 0))).toBeLessThanOrEqual(4)
    expect(assignFrets([[40]], { tuning: GUITAR, maxFret: 24 }).positions[0]).toEqual([{ string: 5, fret: 0 }])
  })

  it("fingers the creator's D-standard riff the way they play it (basstabs1.txt)", () => {
    // B1 C2 F2 C2 G1 G#1×6 B1 G1, played G4 G5 C5 G5 G0 G1×6 G4 G0 (not open C / open F)
    const DSTD = [41, 36, 31, 26] // F2 C2 G1 D1, highest first
    const riff = [35, 36, 41, 36, 31, 32, 32, 32, 32, 32, 32, 35, 31]
    const { positions } = assignFrets([...riff, ...riff].map((p) => [p]), { tuning: DSTD, maxFret: 20 })
    const name = (f: { string: number; fret: number }) => 'FCGD'[f.string] + f.fret
    const once = ['G4', 'G5', 'C5', 'G5', 'G0', 'G1', 'G1', 'G1', 'G1', 'G1', 'G1', 'G4', 'G0']
    expect(positions.map((p) => name(p[0]))).toEqual([...once, ...once])
  })

  it("fingers the creator's second riff in 7th position (basstabs4.txt)", () => {
    const DSTD = [41, 36, 31, 26]
    const a = [38, 45, 50, 48, 46, 45, 43, 45, 46] // D2 A2 D3 C3 A#2 A2 G2 A2 A#2
    const b = [33, 40, 45, 43, 41, 40, 38, 40, 41] // A1 E2 A2 G2 F2 E2 D2 E2 F2
    const { positions } = assignFrets([...a, ...a, ...b, ...b].map((p) => [p]), { tuning: DSTD, maxFret: 20 })
    const name = (f: { string: number; fret: number }) => 'FCGD'[f.string] + f.fret
    const pa = ['G7', 'C9', 'F9', 'F7', 'C10', 'C9', 'C7', 'C9', 'C10']
    const pb = ['D7', 'G9', 'C9', 'C7', 'G10', 'G9', 'G7', 'G9', 'G10']
    expect(positions.map((p) => name(p[0]))).toEqual([...pa, ...pa, ...pb, ...pb])
  })

  it('finds a playable shape for an E major chord', () => {
    const { positions } = assignFrets([[40, 47, 52, 56, 59, 64]], { tuning: GUITAR, maxFret: 24 })
    const byString = Object.fromEntries(positions[0].map((p) => [p.string, p.fret]))
    expect(byString).toEqual({ 0: 0, 1: 0, 2: 1, 3: 2, 4: 2, 5: 0 })
  })

  it('reports notes the instrument cannot play', () => {
    expect(assignFrets([[20], [28]], { tuning: BASS4, maxFret: 20 }).dropped).toBe(1)
  })
})

describe('splitting durations', () => {
  it('uses dotted values and does not cross beats off the beat', () => {
    expect(splitDuration(0, 6, 4)).toEqual(['4{d}'])
    expect(splitDuration(2, 4, 4)).toEqual(['8', '8'])
    expect(splitDuration(0, 16, 4)).toEqual(['1'])
  })
  it('writes triplet beats as complete groups', () => {
    expect(splitDuration(0, 1, 3)).toEqual(['8{tu 3}'])
    expect(splitDuration(0, 4, 3)).toEqual(['4', '8{tu 3}'])
  })
})

describe('audio notes → playable tab', () => {
  function transcribe(notes: RawNote[], tuning: number[], bass: boolean, slotsPerBeat: 3 | 4 = 4, opts = mono) {
    const clean = cleanupNotes(notes, opts)
    const bpm = estimateTempo(clean)!
    const origin = estimateGridOffset(clean, bpm, slotsPerBeat)
    const events = quantize(clean, { bpm, origin, slotsPerBeat })
    const { positions } = assignFrets(events.map((e) => e.pitches), { tuning, maxFret: bass ? 20 : 24 })
    const tex = songToTex({
      title: 'Take 1', tempo: bpm, beatsPerBar: 4, beatValue: 4, slotsPerBeat,
      track: { name: bass ? 'Bass' : 'Guitar', tuning, program: bass ? 33 : 27, bass, events, positions },
    })
    return { bpm, events, score: parseTex(tex), tex }
  }

  it('turns a jittery bass line into the right notes and rhythm', () => {
    // E1 E1 G1 A1 | (long A1, tied over the bar line) ... at 110 bpm, plus a ghost blip
    const line: [number, number, number][] = [
      [0, 28, 2], [2, 28, 2], [4, 31, 4], [8, 33, 4], [12, 28, 2], [14, 31, 2],
      [16, 33, 8], [24, 35, 4], [28, 36, 4],
      [32, 28, 2], [34, 28, 2], [36, 31, 4], [40, 33, 4], [44, 28, 4],
    ]
    const notes = perform(line, 110)
    notes.push({ pitch: 52, start: 1.234, duration: 0.02, amplitude: 0.15 }) // string noise
    const { bpm, score } = transcribe(notes, BASS4, true)
    expect(Math.abs(bpm - 110)).toBeLessThanOrEqual(2)

    const beats = score.tracks[0].staves[0].bars.flatMap((b) => b.voices[0].beats).filter((b) => !b.isRest)
    const played = beats.filter((b) => !b.notes[0].isTieDestination)
    const pitches = played.map((b) => b.notes[0].realValue)
    expect(pitches).toEqual(line.map(([, p]) => p))
    expect(score.tracks[0].staves[0].bars[0].clef).toBe(alphaTab.model.Clef.F4)
    // Bar 1: 8th 8th quarter quarter 8th 8th
    expect(score.tracks[0].staves[0].bars[0].voices[0].beats.map((b) => b.duration)).toEqual([8, 8, 4, 4, 8, 8])
  })

  it('keeps chords together when chords are allowed', () => {
    const r = rng(7)
    const notes: RawNote[] = []
    const chords = [[40, 47, 52, 56, 59, 64], [45, 52, 57, 61, 64], [40, 47, 52, 56, 59, 64], [45, 52, 57, 61, 64]]
    chords.forEach((c, i) => c.forEach((p, k) => notes.push({ pitch: p, start: 0.2 + i * 0.5 + k * 0.006 + r() * 0.004, duration: 0.45, amplitude: 0.6 })))
    // A few single notes so tempo detection has something to lock onto
    for (let i = 0; i < 4; i++) notes.push({ pitch: 64, start: 2.2 + i * 0.5, duration: 0.45, amplitude: 0.6 })
    const { score } = transcribe(notes, GUITAR, false, 4, { ...mono, monophonic: false })
    const first = score.tracks[0].staves[0].bars[0].voices[0].beats[0]
    expect(first.notes.map((n) => n.realValue).sort((a, b) => a - b)).toEqual(chords[0])
  })
})

describe('buildTab', () => {
  it('builds a bass score in 3/4 with triplets from notes, honouring a known grid origin', async () => {
    const { buildTab, noteNameToMidi } = await import('./buildTab')
    expect(noteNameToMidi('E1')).toBe(28)
    expect(noteNameToMidi('Eb4')).toBe(63)
    const bpm = 90
    const trip = 60 / bpm / 3
    const origin = 0.5
    // Bar 1 (3/4): triplet E1 G1 A1 | quarter A1 | quarter E1
    const notes = [[0, 28, 1], [1, 31, 1], [2, 33, 1], [3, 33, 3], [6, 28, 3]].map(([slot, pitch, len]) => ({ pitch, start: origin + slot * trip + 0.004, duration: len * trip * 0.95, amplitude: 0.7 }))
    const built = buildTab(notes, { title: 'Waltz', tuning: 'Bass 4 Standard (E)', monophonic: true, bpm, origin, beatsPerBar: 3, beatValue: 4, slotsPerBeat: 3, minAmplitude: 0.2 })
    const bar = built.score.tracks[0].staves[0].bars[0]
    expect(built.score.masterBars[0].timeSignatureNumerator).toBe(3)
    expect(bar.voices[0].beats.map((b) => [b.isRest ? 'r' : b.notes[0].realValue, b.duration, b.tupletNumerator])).toEqual([
      [28, 8, 3], [31, 8, 3], [33, 8, 3], [33, 4, -1], [28, 4, -1],
    ])
  })
})

describe('single-note mode on the grid', () => {
  it('never produces chords and merges overlapping re-detections', () => {
    const notes: RawNote[] = [
      { pitch: 28, start: 0.0, duration: 0.3, amplitude: 0.8 },
      { pitch: 40, start: 0.05, duration: 0.2, amplitude: 0.4 }, // harmonic landing in the same 16th
      { pitch: 31, start: 0.6, duration: 0.6, amplitude: 0.7 },
      { pitch: 31, start: 0.75, duration: 0.3, amplitude: 0.5 }, // same note re-detected while ringing
    ]
    const clean = cleanupNotes(notes, { ...mono, minDuration: 0.03 })
    const events = quantize(clean, { bpm: 100, origin: 0, slotsPerBeat: 4, monophonic: true })
    expect(events.map((e) => e.pitches)).toEqual([[28], [31]])
  })
})

describe('overtones in chord mode', () => {
  it('drops a quiet octave above a loud root but keeps a played octave', () => {
    const at = (pitch: number, amplitude: number, start = 0) => ({ pitch, start, duration: 0.4, amplitude })
    const events = quantize([at(40, 0.8), at(47, 0.7), at(52, 0.3), at(45, 0.8, 1), at(52, 0.7, 1), at(57, 0.65, 1)], { bpm: 120, origin: 0, slotsPerBeat: 4 })
    expect(events.map((e) => e.pitches)).toEqual([[40, 47], [45, 52, 57]])
  })
})

describe('loudness gate', () => {
  it('drops notes that sit on background noise and detects silent takes', async () => {
    const { gateNotes, isSilent, loudnessEnvelope } = await import('./loudness')
    const sr = 8000
    const pcm = new Float32Array(sr * 2)
    const r = rng(3)
    for (let i = 0; i < pcm.length; i++) pcm[i] = (r() - 0.5) * 0.0004 // faint hiss (~ -75 dBFS)
    for (let i = 0; i < 0.3 * sr; i++) pcm[Math.round(0.5 * sr) + i] += Math.sin(i * 0.2) * 0.5 * Math.exp(-i / sr * 4) // a played note at 0.5 s
    const env = loudnessEnvelope(pcm, sr)
    const notes = [
      { pitch: 40, start: 0.5, duration: 0.3, amplitude: 0.8 },
      { pitch: 55, start: 1.2, duration: 0.2, amplitude: 0.9 }, // "confident" note on hiss only
    ]
    expect(gateNotes(notes, env).map((n) => n.pitch)).toEqual([40])
    expect(isSilent(env)).toBe(false)
    expect(isSilent(loudnessEnvelope(pcm.map((_, i) => (i < 100 ? 0 : 0.0002)), sr))).toBe(true)
  })
})

describe('your setup: D standard bass at A = 432 Hz, key of C', () => {
  it('writes frets for D G C F tuning and the key signature', async () => {
    const { buildTab } = await import('./buildTab')
    // Scattered notes C2, D1, F2, A1 stay in first position: open C, open D, C-string 5, G-string 2
    const notes = [[0, 36], [2, 26], [4, 41], [6, 33]].map(([slot, pitch]) => ({ pitch, start: 0.5 + slot * 0.125, duration: 0.24, amplitude: 0.7 }))
    const built = buildTab(notes, { title: 'D std', tuning: 'Bass 4 D Standard (D G C F)', monophonic: true, bpm: 120, origin: 0.5, beatsPerBar: 4, beatValue: 4, slotsPerBeat: 4, minAmplitude: 0.2, keySignature: 'C' })
    const beats = built.score.tracks[0].staves[0].bars[0].voices[0].beats.filter((b) => !b.isRest)
    // alphaTab strings: 1 = lowest (D=1, G=2, C=3, F=4)
    expect(beats.map((b) => [b.notes[0].realValue, b.notes[0].string, b.notes[0].fret])).toEqual([[36, 3, 0], [26, 1, 0], [41, 3, 5], [33, 2, 2]])
    expect(built.score.masterBars[0].keySignature).toBe(0)
  })
})
