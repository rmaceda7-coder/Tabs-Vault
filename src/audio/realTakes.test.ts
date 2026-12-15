/**
 * Accuracy of the waveform detector on the recordings in .test-audio (git-ignored).
 * Skipped when the files are not there. Each <name>.wav needs a <name>.json with
 * { a4, notes: [MIDI…], tuning?, from?, to? } (from/to: seconds to score).
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { detectMonoNotes, dropStringNoise } from './monoDetect'
import { cleanupNotes } from './notes'

const DIR = 'D:/Dev/Projects/TabsVault/.test-audio/'
const SR = 22050

function readWav(path: string): { pcm: Float32Array; sr: number } {
  const b = readFileSync(path)
  let p = 12, sr = 0, ch = 1, bits = 16
  let data: Buffer | null = null
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4), size = b.readUInt32LE(p + 4)
    if (id === 'fmt ') { ch = b.readUInt16LE(p + 10); sr = b.readUInt32LE(p + 12); bits = b.readUInt16LE(p + 22) }
    if (id === 'data') data = b.subarray(p + 8, p + 8 + size)
    p += 8 + size + (size % 2)
  }
  if (!data || bits !== 16) throw new Error('16-bit PCM WAV expected')
  const n = data.length / 2 / ch
  const pcm = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let c = 0; c < ch; c++) s += data.readInt16LE((i * ch + c) * 2)
    pcm[i] = s / ch / 32768
  }
  return { pcm, sr }
}

/** Same as toModelInput: resample to 22.05 kHz, sped up by 440/a4. Times scale by `rate`. */
function modelInput(pcm: Float32Array, sr: number, a4: number) {
  const rate = 440 / a4
  const out = new Float32Array(Math.floor(((pcm.length / sr) / rate) * SR))
  for (let k = 0; k < out.length; k++) {
    const x = (k / SR) * rate * sr, i = Math.floor(x), f = x - i
    out[k] = (pcm[i] ?? 0) * (1 - f) + (pcm[i + 1] ?? 0) * f
  }
  return { pcm: out, rate }
}

const lcs = (a: number[], b: number[]) => {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1])
  return dp[a.length][b.length]
}

const RANGES: Record<string, [number, number]> = {
  'Bass 4 D Standard (D G C F)': [26, 61],
  'Bass 4 Standard (E)': [28, 63],
}

const OPEN: Record<string, number[]> = {
  'Bass 4 D Standard (D G C F)': [41, 36, 31, 26],
  'Bass 4 Standard (E)': [43, 38, 33, 28],
}

const takes = [
  // Real takes: the extras are G#1 runs heard as 7–8 notes where the written tab says x6 (unconfirmed which is right).
  { name: 'BassRecording1', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 },
  { name: 'BassRecording2', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 },
  { name: 'BassRecording3', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 },
  { name: 'BassRecording4', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 },
  { name: 'BassRecording5', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 }, // new riff (basstabs4.txt)
  { name: 'BassRecording6', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 }, // same riff (basstabs5.txt)
  { name: 'BassRecording7', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 }, // riff 2 twice, ~130 then ~140, no click (basstabs6.txt)
  { name: 'BassRecording8', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 }, // riff 1 x4 (basstabs7.txt)
  { name: 'BassRecording9', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 }, // riff 2 (basstabs9.txt)
  { name: 'BassRecording10', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 }, // riff 2, last F2 held with vibrato (basstabs10.txt)
  { name: 'Recording11', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 }, // riff 2 again; app missed the 13th note (basstabs11.txt)
  { name: 'Recording12', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 }, // riff 2 + open G held (basstabs12.txt)
  { name: 'Recording13', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.2 }, // riff 1 x4 (basstabs13.txt)
  { name: 'Recording15', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.9, maxExtra: 0.24 }, // 3.7 min, 4 riffs (basstabs14.txt + audio review), runs as one unit; 411/450, 103 extra (2026-12-11)
  { name: 'Recording16', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 0.92, maxExtra: 0.21 }, // 97 s, the 4 riffs x2 (basstabs15.txt), runs as one unit; 200/211, 41 extra (2026-12-11)
  { name: 'dstd-bass-C-432-132bpm', tuning: 'Bass 4 D Standard (D G C F)', minMatch: 1, maxExtra: 0 },
  { name: 'bass-line-100bpm', tuning: 'Bass 4 Standard (E)', minMatch: 1, maxExtra: 0.06 },
]

describe('waveform detector on real and synthetic takes', () => {
  for (const t of takes) {
    const has = existsSync(DIR + t.name + '.wav') && existsSync(DIR + t.name + '.json')
    it.skipIf(!has)(t.name, () => {
      const exp = JSON.parse(readFileSync(DIR + t.name + '.json', 'utf8'))
      const a4 = exp.a4 ?? 440
      const wav = readWav(DIR + t.name + '.wav')
      const { pcm, rate } = modelInput(wav.pcm, wav.sr, a4)
      const [minPitch, maxPitch] = RANGES[t.tuning]
      const det = detectMonoNotes(pcm, SR, { minPitch, maxPitch, openPitches: OPEN[t.tuning], split: process.env.SPLIT !== '0', riseDb: Number(process.env.RISE ?? 5), envelopeSec: process.env.ENV ? Number(process.env.ENV) : undefined, lookback: process.env.LOOK ? Number(process.env.LOOK) : undefined, replucks: process.env.REP !== '0', repluckDb: process.env.DIP ? Number(process.env.DIP) : undefined })
      const raw = (process.env.NOISE === '0' ? (x: typeof det) => x : (x: typeof det) => dropStringNoise(x, OPEN[t.tuning]))(det)
        .filter((n) => n.pitched)
        .map((n) => ({ ...n, start: n.start * rate, duration: n.duration * rate }))
      const clean = cleanupNotes(raw, { minPitch, maxPitch, minAmplitude: 0, minDuration: 0.035, monophonic: true })
      const scored = clean.filter((n) => n.start >= (exp.from ?? 0) && n.start <= (exp.to ?? Infinity))
      // Runs of "flexible" pitches (a galop played 6+ times) count as one unit on both sides.
      const flex = new Set<number>(exp.flexible ?? [])
      const flexCount = scored.filter((n) => flex.has(n.pitch)).length
      const collapse = (v: number[]) => v.filter((p, i) => !(flex.has(p) && v[i - 1] === p))
      const got = collapse(scored.map((n) => n.pitch))
      exp.notes = collapse(exp.notes)
      const m = lcs(exp.notes, got)
      const N = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
      console.log(`${t.name}: ${m}/${exp.notes.length} matched, ${got.length - m} extra, galop notes ${flexCount}\n  ` +
        scored.map((n) => `${n.start.toFixed(2)}:${N[n.pitch % 12]}${Math.floor(n.pitch / 12) - 1}`).join(' '))
      if (process.env.ALIGN === t.name) {
        // where the misses and extras are: walk the LCS table back
        const a = exp.notes as number[], g = got, sc = scored.filter((n, i) => !(flex.has(n.pitch) && scored[i - 1]?.pitch === n.pitch))
        const dp = Array.from({ length: a.length + 1 }, () => new Array(g.length + 1).fill(0))
        for (let i = 1; i <= a.length; i++) for (let j = 1; j <= g.length; j++) dp[i][j] = a[i - 1] === g[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1])
        const ops: string[] = []
        let i = a.length, j = g.length
        const nm = (p: number) => N[p % 12] + (Math.floor(p / 12) - 1)
        while (i > 0 || j > 0) {
          if (i > 0 && j > 0 && a[i - 1] === g[j - 1]) { ops.push(nm(a[i - 1])); i--; j-- }
          else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) { ops.push(`+${nm(g[j - 1])}@${sc[j - 1].start.toFixed(1)}`); j-- }
          else { ops.push(`-${nm(a[i - 1])}`); i-- }
        }
        console.log('ALIGN ' + ops.reverse().join(' '))
      }
      expect(m / exp.notes.length).toBeGreaterThanOrEqual(t.minMatch)
      expect((got.length - m) / exp.notes.length).toBeLessThanOrEqual(t.maxExtra)
    }, 60000) // the 3–4 minute takes need ~5 s each
  }
})

describe('in-app recording path (tempo and bar 1 from the metronome)', () => {
  const name = process.env.TAKE ?? 'BassRecording2' // recorded in the app at 128 BPM, 1-bar count-in, click through speakers
  const has = existsSync(DIR + name + '.wav')
  it.skipIf(!has)('places the riff on the beat', async () => {
    const { findClickSync } = await import('./clickSync')
    const { buildTab } = await import('./buildTab')
    const wav = readWav(DIR + name + '.wav')
    const sync = findClickSync(wav.pcm, wav.sr, { bpm: 128, beatsPerBar: 4, lead: 0.1, countInBars: 1 })
    console.log('click sync:', sync)
    expect(sync).not.toBeNull()
    if (name === 'BassRecording2') expect(Math.abs(sync!.origin - 0.42)).toBeLessThan(0.02)

    const { pcm, rate } = modelInput(wav.pcm, wav.sr, 432)
    const raw = dropStringNoise(detectMonoNotes(pcm, SR, { minPitch: 26, maxPitch: 61, riseDb: 5, openPitches: [41, 36, 31, 26] }), [41, 36, 31, 26])
      .filter((n) => n.pitched)
      .map((n) => ({ pitch: n.pitch, start: n.start * rate, duration: n.duration * rate, amplitude: n.amplitude, legato: n.legato }))
    const N = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
    const show = (origin: number, bpm = 128, map?: { warp: (t: number) => number; changes: { bar: number; bpm: number }[] }) => {
      const t = buildTab(raw, { title: 't', tuning: 'Bass 4 D Standard (D G C F)', monophonic: true, bpm, origin, beatsPerBar: 4, beatValue: 4, slotsPerBeat: 4, minAmplitude: 0.15, warp: map?.warp, tempoChanges: map?.changes })
      const bars = t.score.tracks[0].staves[0].bars.map((b) => b.voices[0].beats.map((x) =>
        x.isRest ? 'r' + x.duration : (x.notes[0].isTieDestination ? '~' : N[x.notes[0].realValue % 12] + (Math.floor(x.notes[0].realValue / 12) - 1) + '(' + 'DGCF'[x.notes[0].string - 1] + x.notes[0].fret + ')') + '/' + x.duration).join(' '))
      return bars
    }
    console.log('detected (L = legato split):', raw.filter((n) => n.start > 2 && n.start < 7.6).map((n) => `${n.start.toFixed(2)}:${N[n.pitch % 12]}${Math.floor(n.pitch / 12) - 1}${(n as { legato?: boolean }).legato ? "L" : ""}~a${n.amplitude.toFixed(2)}`).join(' '))
    console.log('OLD origin 0.15 (reported latency):\n  ' + show(0.15).slice(0, 4).join('\n  '))
    // as the app does: nudge the grid (±80 ms) to where the notes actually landed
    const { fitPlayedTempo } = await import('./notes')
    const played = fitPlayedTempo(raw, 128, sync!.origin, 4)
    const origin = played.origin
    // as the app does: the tempo map from bar 1
    const { mapTempo } = await import('./tempoMap')
    const map = mapTempo(raw, { bpm: played.bpm, origin, beatsPerBar: 4 })
    console.log('played tempo', played.bpm, 'map', map.bpm, 'changes', JSON.stringify(map.changes))
    // the creator's takes are steady: no tempo markings
    expect(map.changes).toEqual([])
    const fixed = show(origin, map.bpm, map)
    console.log('CLICK origin ' + sync!.origin.toFixed(3) + ' refined ' + origin.toFixed(3) + ':\n  ' + fixed.join('\n  '))
    // the riff starts on beat 1 of bar 2 (bar 1 is the bar the player waits)
    if (!['BassRecording5', 'BassRecording6'].includes(name)) expect(fixed[1].startsWith('B1')).toBe(true)
  })
})
