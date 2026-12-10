// Synthetic bass takes with tempo changes (D standard bass at A4 = 432), for the tempo map work.
// Each WAV comes with a JSON: notes (MIDI, in order), the tempo of every bar, beats per bar.
// usage: node scripts/make-tempo-audio.mjs .test-audio
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SR = 44100
const A4 = 432
const outDir = process.argv[2]

function pluck(out, startSec, midi, durSec, amp, seed) {
  const f = A4 * Math.pow(2, (midi - 69) / 12)
  const N = Math.round(SR / f)
  const buf = new Float32Array(N)
  let s = seed
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1
  for (let i = 0; i < N; i++) buf[i] = rnd()
  const start = Math.round(startSec * SR), len = Math.round(durSec * SR)
  let idx = 0
  for (let i = 0; i < len && start + i < out.length; i++) {
    const a = buf[idx], b = buf[(idx + 1) % N]
    buf[idx] = 0.996 * (0.5 * a + 0.5 * b)
    out[start + i] += a * amp * (i > len - 400 ? (len - i) / 400 : 1)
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

// The creator's second riff (basstabs4.txt), 2 bars of 4/4 per phrase: [beat position, midi, beats]
const A = [[0, 38, 1], [1, 45, 1], [2, 50, 1], [3, 48, 1], [4, 46, 1], [5, 45, 1], [6, 43, 0.5], [6.5, 45, 0.5], [7, 46, 1]]
const B = [[0, 33, 1], [1, 40, 1], [2, 45, 1], [3, 43, 1], [4, 41, 1], [5, 40, 1], [6, 38, 0.5], [6.5, 40, 0.5], [7, 41, 1]]
const song = [A, A, B, B].flatMap((p, i) => p.map(([b, m, d]) => [b + i * 8, m, d]))
const BARS = 8, BPB = 4

/** Renders the song with a tempo per bar; tempoAt(beat) gives the tempo inside a bar (for ramps). */
function render(name, tempoAt, describe) {
  const lead = 0.6
  // time of every beat position (integrate 60 / tempo in small steps)
  const timeOf = (beat) => { let t = lead; for (let x = 0; x < beat; x += 0.01) t += (60 / tempoAt(x)) * Math.min(0.01, beat - x); return t }
  const end = timeOf(BARS * BPB) + 1.5
  const out = new Float32Array(Math.round(end * SR))
  song.forEach(([b, m, d], i) => {
    const t = timeOf(b) + ((i * 7) % 5 - 2) * 0.004 // a little human timing
    pluck(out, t, m, timeOf(b + d) - timeOf(b) - 0.01, 0.8, i + 5)
  })
  const barTempos = Array.from({ length: BARS }, (_, k) => Math.round(BPB * 60 / (timeOf((k + 1) * BPB) - timeOf(k * BPB))))
  writeWav(join(outDir, name + '.wav'), out)
  writeFileSync(join(outDir, name + '.json'), JSON.stringify({ source: describe, tuning: 'Bass 4 D Standard (D G C F)', a4: A4, beatsPerBar: BPB, barTempos, notes: song.map(([, m]) => m), flexible: [] }))
  console.log(name, barTempos.join(' '))
}

render('tempo-jump-100-130', (beat) => (beat < 4 * BPB ? 100 : 130), 'synthetic: bars 1-4 at 100, bars 5-8 at 130')
render('tempo-ramp-100-130', (beat) => 100 + (30 * beat) / (BARS * BPB), 'synthetic: 100 rising steadily to 130 over 8 bars')
render('tempo-steady-124', () => 124, 'synthetic: steady 124 (must stay one tempo)')
