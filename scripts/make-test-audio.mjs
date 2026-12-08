// Generates synthetic plucked-string (Karplus-Strong) test recordings as 16-bit WAV files,
// with JSON files listing the notes that were played (used to score Audio → tab accuracy).
// usage: node scripts/make-test-audio.mjs .test-audio
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SR = 44100
const outDir = process.argv[2]

function pluck(out, startSec, midi, durSec, amp, brightness = 0.5, seed = 1, a4 = 440) {
  const f = a4 * Math.pow(2, (midi - 69) / 12)
  const N = Math.round(SR / f)
  const buf = new Float32Array(N)
  let s = seed
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1
  for (let i = 0; i < N; i++) buf[i] = rnd()
  const start = Math.round(startSec * SR)
  const len = Math.round(durSec * SR)
  const decay = 0.996
  let idx = 0
  for (let i = 0; i < len && start + i < out.length; i++) {
    const a = buf[idx]
    const b = buf[(idx + 1) % N]
    buf[idx] = decay * (brightness * a + (1 - brightness) * b)
    // short release at the end so notes stop cleanly
    const rel = i > len - 400 ? (len - i) / 400 : 1
    out[start + i] += a * amp * rel
    idx = (idx + 1) % N
  }
}

function writeWav(path, data) {
  let peak = 0
  for (const v of data) peak = Math.max(peak, Math.abs(v))
  const g = peak > 0 ? 0.8 / peak : 1
  const b = Buffer.alloc(44 + data.length * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + data.length * 2, 4); b.write('WAVE', 8)
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(data.length * 2, 40)
  for (let i = 0; i < data.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(data[i] * g * 32767))), 44 + i * 2)
  writeFileSync(path, b)
}

// Bass line, 100 bpm, 16th slots: [slot, midi, slots]
const bpm = 100
const s16 = 60 / bpm / 4
const lead = 0.5
const bassLine = [
  [0, 28, 2], [2, 28, 2], [4, 31, 4], [8, 33, 4], [12, 28, 2], [14, 31, 2],
  [16, 33, 8], [24, 35, 4], [28, 36, 4],
  [32, 28, 2], [34, 28, 2], [36, 31, 4], [40, 33, 4], [44, 28, 2], [46, 31, 2],
  [48, 33, 4], [52, 31, 4], [56, 28, 8],
]
const bass = new Float32Array(Math.round((lead + 64 * s16 + 1) * SR))
bassLine.forEach(([slot, midi, len], i) => pluck(bass, lead + slot * s16 + (i % 3 - 1) * 0.008, midi, len * s16 * 0.95, 0.8, 0.5, i + 3))
writeWav(join(outDir, 'bass-line-100bpm.wav'), bass)
writeFileSync(join(outDir, 'bass-line-100bpm.json'), JSON.stringify({ bpm, notes: bassLine.map(([, m]) => m) }))

// Guitar riff with power chords, 120 bpm
const gbpm = 120
const g16 = 60 / gbpm / 4
const riff = [
  [0, [40, 47], 2], [2, [40, 47], 2], [4, [43, 50], 4], [8, [45, 52], 4], [12, [40, 47], 4],
  [16, [40, 47], 2], [18, [40, 47], 2], [20, [46, 53], 2], [22, [45, 52], 6], [28, [43, 50], 4],
]
const gtr = new Float32Array(Math.round((lead + 32 * g16 + 1) * SR))
riff.forEach(([slot, chord, len], i) => chord.forEach((m, k) => pluck(gtr, lead + slot * g16 + k * 0.004, m, len * g16 * 0.95, 0.6, 0.6, i * 7 + k + 1)))
writeWav(join(outDir, 'guitar-powerchords-120bpm.wav'), gtr)
writeFileSync(join(outDir, 'guitar-powerchords-120bpm.json'), JSON.stringify({ bpm: gbpm, chords: riff.map(([, c]) => c) }))
// The user's setup: D standard bass (D1 G1 C2 F2) tuned to A4 = 432 Hz, key of C, 132 bpm
{
  const bpm = 132, s16 = 60 / bpm / 4, a4 = 432
  // C major bass line: C2 C2 G1 A1 | F1 F1 C2 E2? (E2 = 40) | D1 D1 F1 G1 | C2 G1 C2(long)
  const line = [
    [0, 36, 2], [2, 36, 2], [4, 31, 4], [8, 33, 4], [12, 29, 2], [14, 29, 2],
    [16, 36, 4], [20, 40, 4], [24, 38, 4], [28, 36, 4],
    [32, 26, 2], [34, 26, 2], [36, 29, 4], [40, 31, 4], [44, 33, 2], [46, 35, 2],
    [48, 36, 4], [52, 31, 4], [56, 36, 8],
  ]
  const out = new Float32Array(Math.round((0.5 + 64 * s16 + 1) * SR))
  line.forEach(([slot, midi, len], i) => pluck(out, 0.5 + slot * s16 + ((i % 3) - 1) * 0.006, midi, len * s16 * 0.95, 0.8, 0.5, i + 11, a4))
  writeWav(join(outDir, 'dstd-bass-C-432-132bpm.wav'), out)
  writeFileSync(join(outDir, 'dstd-bass-C-432-132bpm.json'), JSON.stringify({ bpm, a4, notes: line.map(([, m]) => m) }))
  // Sustained open D string (D1) at 432 for the tuner
  const d = new Float32Array(Math.round(30 * SR))
  for (let k = 0; k < 15; k++) pluck(d, k * 2, 26, 2, 0.6, 0.6, k + 1, a4)
  writeWav(join(outDir, 'open-D1-432.wav'), d)
}
console.log('ok')
