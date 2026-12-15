/**
 * Tempo map accuracy on takes with tempo changes (synthetic, from scripts/make-tempo-audio.mjs,
 * and the creator's takes when they exist). Skipped when the files are absent (.test-audio is
 * git-ignored). Measures, for the upload path: notes right, notes on the right beat of the right
 * bar, and the tempo written for each bar.
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildTab } from './buildTab'
import { dropStringNoise, detectMonoNotes } from './monoDetect'
import { cleanupNotes, estimateGridOffset, estimateTempo, fitPlayedTempo, type RawNote } from './notes'
import { mapTempo, trackBeats } from './tempoMap'

const DIR = 'D:/Dev/Projects/TabsVault/.test-audio/'
const SR = 22050
const OPEN = [41, 36, 31, 26]

function readWav(path: string): { pcm: Float32Array; sr: number } {
  const b = readFileSync(path)
  let p = 12, sr = 0
  let data: Buffer | null = null
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4), size = b.readUInt32LE(p + 4)
    if (id === 'fmt ') sr = b.readUInt32LE(p + 12)
    if (id === 'data') data = b.subarray(p + 8, p + 8 + size)
    p += 8 + size + (size % 2)
  }
  const n = data!.length / 2, pcm = new Float32Array(n)
  for (let i = 0; i < n; i++) pcm[i] = data!.readInt16LE(i * 2) / 32768
  return { pcm, sr }
}

function modelInput(pcm: Float32Array, sr: number, a4: number) {
  const rate = 440 / a4
  const out = new Float32Array(Math.floor(((pcm.length / sr) / rate) * SR))
  for (let k = 0; k < out.length; k++) {
    const x = (k / SR) * rate * sr, i = Math.floor(x), f = x - i
    out[k] = (pcm[i] ?? 0) * (1 - f) + (pcm[i + 1] ?? 0) * f
  }
  return { pcm: out, rate }
}

/** Detected notes of a take, on the original timeline (as the app's upload path sees them). */
export function takeNotes(name: string, a4: number): RawNote[] {
  const wav = readWav(DIR + name + '.wav')
  const { pcm, rate } = modelInput(wav.pcm, wav.sr, a4)
  const det = dropStringNoise(detectMonoNotes(pcm, SR, { minPitch: 26, maxPitch: 61, riseDb: 5, openPitches: OPEN }), OPEN)
  return det.filter((n) => n.pitched).map((n) => ({ pitch: n.pitch, start: n.start * rate, duration: n.duration * rate, amplitude: n.amplitude }))
}

/** Expected beat position of every note (synthetic songs: the riff A A B B). */
const RIFF_BEATS = [0, 1, 2, 3, 4, 5, 6, 6.5, 7]
const songBeats = (passes: number) => Array.from({ length: passes }, (_, i) => RIFF_BEATS.map((b) => b + i * 8)).flat()

export interface TabCheck { pitches: string; onBeat: string; tempos: string[] }

/** Builds the tab the upload path would build, then scores notes, beat positions and bar tempos. */
export function checkTab(raw: RawNote[], exp: { notes: number[]; beatsPerBar: number }, timing: (notes: RawNote[]) => { bpm: number; origin: number; tempoMap?: { bar: number; bpm: number }[]; warp?: (t: number) => number }): TabCheck {
  const clean = cleanupNotes(raw, { minPitch: 26, maxPitch: 61, minAmplitude: 0, minDuration: 0.035, monophonic: true })
  const tm = timing(clean)
  const built = buildTab(raw, { title: 't', tuning: 'Bass 4 D Standard (D G C F)', monophonic: true, bpm: tm.bpm, origin: tm.origin, beatsPerBar: exp.beatsPerBar, beatValue: 4, slotsPerBeat: 4, minAmplitude: 0.15, tempoChanges: tm.tempoMap, warp: tm.warp } as Parameters<typeof buildTab>[1])
  // note positions in beats from the tab
  const got: { beat: number; pitch: number }[] = []
  built.score.tracks[0].staves[0].bars.forEach((bar, bi) => {
    let pos = 0
    for (const b of bar.voices[0].beats) {
      const len = (4 / b.duration) * (b.dots ? 1.5 : 1) * (b.tupletDenominator > 0 && b.tupletNumerator > 0 ? b.tupletDenominator / b.tupletNumerator : 1)
      if (!b.isRest && !b.notes[0].isTieDestination) got.push({ beat: bi * exp.beatsPerBar + pos, pitch: b.notes[0].realValue })
      pos += len
    }
  })
  const expBeats = songBeats(exp.notes.length / RIFF_BEATS.length)
  // align: the tab may start the song in bar 1 or later; try whole-bar offsets
  let best = { right: 0, onBeat: 0 }
  for (let shift = -2 * exp.beatsPerBar; shift <= 2 * exp.beatsPerBar; shift += exp.beatsPerBar) {
    let right = 0, onBeat = 0
    let j = 0
    exp.notes.forEach((p, i) => {
      while (j < got.length && got[j].beat - shift < expBeats[i] - 0.3) j++
      const g = got[j]
      if (g && Math.abs(g.beat - shift - expBeats[i]) < 0.3 && g.pitch === p) { right++; if (Math.abs(g.beat - shift - expBeats[i]) < 0.01) onBeat++ }
    })
    if (onBeat > best.onBeat || (onBeat === best.onBeat && right > best.right)) best = { right, onBeat }
  }
  // tempo markings: "bar:bpm" for every bar that carries one (bars counted from 1)
  const tempos = built.score.masterBars.flatMap((mb, i) => mb.tempoAutomations.length ? [`${i + 1}:${Math.round(mb.tempoAutomations[0].value)}`] : [])
  return { pitches: `${best.right}/${exp.notes.length}`, onBeat: `${best.onBeat}/${exp.notes.length}`, tempos }
}

/** Today's upload timing: one tempo for the whole take. */
export const singleTempo = (notes: RawNote[]) => {
  const rough = estimateTempo(notes) ?? 100
  return fitPlayedTempo(notes, rough, estimateGridOffset(notes, rough, 4), 4)
}

/** Tempo map timing: tracked beats, bar 1 on the beat nearest the first note. */
export const mappedTempo = (notes: RawNote[]) => {
  const rough = estimateTempo(notes) ?? 100
  const beats = trackBeats(notes, { bpm: rough })
  const first = Math.min(...notes.map((n) => n.start))
  const db = beats.reduce((bi, b, i) => (Math.abs(b - first) < Math.abs(beats[bi] - first) ? i : bi), 0)
  const m = mapTempo(notes, { bpm: rough, origin: beats[db], beatsPerBar: 4 })
  return { bpm: m.bpm, origin: 0, tempoMap: m.changes, warp: m.warp }
}

/** In-app recording with the click off: bar 1 from the count-in, tempo from the playing (as AudioImport does). */
export const noClickRecording = (notes: RawNote[]) => {
  const origin = Math.min(...notes.map((n) => n.start)) + 0.03 // the count-in's bar 1, ~30 ms off
  const t = estimateTempo(notes) ?? 100
  const played = fitPlayedTempo(notes, t, origin, 4)
  const m = mapTempo(notes, { bpm: played.bpm, origin: played.origin, beatsPerBar: 4 })
  return { bpm: m.bpm, origin: 0, tempoMap: m.changes, warp: m.warp }
}

const takes = ['tempo-jump-100-130', 'tempo-ramp-100-130', 'tempo-steady-124', 'BassRecording7', 'BassRecording9', 'BassRecording10', 'Recording11']

describe('tempo changes (upload path)', () => {
  for (const name of takes) {
    const has = existsSync(DIR + name + '.wav')
    it.skipIf(!has)(name, () => {
      const exp = JSON.parse(readFileSync(DIR + name + '.json', 'utf8'))
      const raw = takeNotes(name, exp.a4)
      const r = checkTab(raw, exp, singleTempo)
      console.log(`${name} [single tempo]: notes ${r.pitches}, on beat ${r.onBeat}, markings ${r.tempos.join(' ')} (true per bar ${exp.barTempos?.join(' ') ?? exp.source})`)
      const m = checkTab(raw, exp, mappedTempo)
      console.log(`${name} [tempo map]   : notes ${m.pitches}, on beat ${m.onBeat}, markings ${m.tempos.join(' ')}`)
      expect(m.pitches).toBe(`${exp.notes.length}/${exp.notes.length}`)
      // the creator's take 7: two A2s played ~120 ms late (a 16th at 147) are written where played
      const onBeat = Number(m.onBeat.split('/')[0])
      expect(onBeat).toBeGreaterThanOrEqual(name.startsWith('BassRecording') ? exp.notes.length - 2 : exp.notes.length)
      const marks = m.tempos.map((x) => x.split(':').map(Number))
      // take 7: attempt 1 ~130, attempt 2 ~140 (measured 129 and 147), the change where attempt 2 starts
      if (name === 'BassRecording7') expect(marks.map(([bar]) => bar)).toEqual([1, 9])
      // take 9: one steady tempo; A2 and D3 plucked while the previous string rings, on the beat
      if (name === 'BassRecording9') { expect(marks.length).toBe(1); expect(m.onBeat).toBe('36/36') }
      // take 10: A2 read as D1 (common period with the held D2's overtone), D3 missed; fixed
      if (name === 'BassRecording10') { expect(marks.length).toBe(1); expect(m.onBeat).toBe('36/36') }
      // take 11: C3 (F7) read as C2 (open-string period; only even harmonics sounded); fixed
      if (name === 'Recording11') { expect(marks.length).toBe(1); expect(m.onBeat).toBe('36/36') }
      if (name.includes('steady')) expect(marks.length).toBe(1)
      if (name.includes('jump')) expect(marks.map(([bar]) => bar)).toEqual([1, 5])
      if (name.includes('ramp')) expect(marks.length).toBeGreaterThanOrEqual(3)
      const nc = checkTab(raw, exp, noClickRecording)
      console.log(`${name} [rec, no click]: notes ${nc.pitches}, on beat ${nc.onBeat}, markings ${nc.tempos.join(' ')}`)
      // take 9 without the click: 135 BPM fitted instead of 134, one note a 16th off since the
      // detector's times stopped drifting 0.23 % early (2026-12-11; the tempo map path is exact)
      if (name === 'BassRecording9') expect(Number(nc.onBeat.split('/')[0])).toBeGreaterThanOrEqual(exp.notes.length - 1)
      else expect(nc.onBeat).toBe(m.onBeat)
    })
  }
})
