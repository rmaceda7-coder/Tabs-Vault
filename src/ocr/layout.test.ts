import { describe, expect, it } from 'vitest'
import { despeckle, estimateSkew, findBands, groupSystems, rebuildTabText, removeBands, trackLines, type Band, type Bitmap, type OcrLine, type OcrSymbol } from './layout'
import { parseAsciiTab } from '../import/asciiTab'

const W = 600
function blank(h: number): Bitmap {
  return { width: W, height: h, data: new Uint8Array(W * h) }
}
const set = (b: Bitmap, x: number, y: number) => { if (x >= 0 && y >= 0 && x < b.width && y < b.height) b.data[y * b.width + x] = 1 }
/** a typed-looking dashed line: 12 px dashes, 4 px gaps, 3 px thick */
function dashes(b: Bitmap, y: number, x0 = 60, x1 = 560) {
  for (let x = x0; x <= x1; x++) if ((x - x0) % 16 < 12) for (let t = 0; t < 3; t++) set(b, x, y + t)
}
/** a digit-like vertical stroke crossing the line */
function stroke(b: Bitmap, x: number, yMid: number) {
  for (let y = yMid - 14; y <= yMid + 14; y++) for (let t = 0; t < 3; t++) set(b, x + t, y)
}

describe('ink analysis', () => {
  it('finds dashed string lines with their extent, and groups systems by spacing', () => {
    const b = blank(400)
    for (const y of [40, 80, 120, 160, 260, 300, 340, 380]) dashes(b, y)
    const bands = findBands(b)
    expect(bands.map((x) => Math.round(x.y))).toEqual([41, 81, 121, 161, 261, 301, 341, 381])
    expect(bands[0].x0).toBe(60)
    expect(bands[0].x1).toBeGreaterThan(550)
    expect(groupSystems(bands).map((s) => s.length)).toEqual([4, 4])
  })

  it('tracks faint, broken lines past a fold without jumping between lines', () => {
    // two 6-line staves; left of the fold the lines are solid, right of it the paper drops by
    // 8 px and each line shows only in some strips (faint ink breaking up after thresholding)
    const w = 1800, h = 520
    const b: Bitmap = { width: w, height: h, data: new Uint8Array(w * h) }
    const ys = [60, 90, 120, 150, 180, 210, 300, 330, 360, 390, 420, 450]
    let seed = 3
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const sw = w / 20
    for (const y0 of ys) for (let s = 0; s < 20; s++) {
      const right = s >= 10
      if (right && rand() < 0.45) continue
      const y = y0 + (right ? 8 : 0) + (right ? Math.round((rand() - 0.5) * 6) : 0)
      for (let x = Math.max(40, Math.round(s * sw)); x < Math.min(w - 40, Math.round((s + 1) * sw)); x++) for (let t = 0; t < 3; t++) b.data[(y + t) * w + x] = 1
    }
    const bands = trackLines(b)
    expect(bands.length).toBe(12)
    bands.forEach((band, i) => {
      for (const [x, y] of band.pts!) expect(Math.abs(y - (ys[i] + 1 + (x >= w / 2 ? 8 : 0)))).toBeLessThan(8)
    })
  })

  it('ignores short runs and page borders', () => {
    const b = blank(120)
    for (let x = 0; x < W; x++) set(b, x, 2) // border along the top
    for (let x = 100; x < 160; x++) set(b, x, 60) // a short stroke (an underline, a letter)
    expect(findBands(b)).toEqual([])
  })

  it('erases the line but keeps the characters that cross it', () => {
    const b = blank(100)
    dashes(b, 50)
    stroke(b, 300, 51)
    const bands = findBands(b)
    const clean = removeBands(b, bands)
    // dash pixels away from the stroke are gone
    expect(clean.data[51 * W + 100]).toBe(0)
    // the stroke survives, including where it crosses the line
    for (const y of [40, 51, 62]) expect(clean.data[y * W + 301]).toBe(1)
  })

  it('measures skew', () => {
    const b = blank(300)
    const t = Math.tan((2 * Math.PI) / 180)
    for (const y0 of [60, 120, 180, 240]) for (let x = 40; x < 560; x++) if ((x - 40) % 16 < 12) for (let k = 0; k < 3; k++) set(b, x, Math.round(y0 + x * t) + k)
    expect(estimateSkew(b)).toBeCloseTo(2, 0)
  })

  it('removes specks, keeps strokes', () => {
    const b = blank(60)
    set(b, 10, 10); set(b, 11, 10) // 2-pixel speck
    stroke(b, 100, 30)
    const d = despeckle(b, 24)
    expect(d.data[10 * W + 10]).toBe(0)
    expect(d.data[30 * W + 101]).toBe(1)
  })
})

/** OCR symbol of one character (glyph 14 wide, 28 tall) centred on y */
const sym = (t: string, x: number, y: number, conf = 90): OcrSymbol => ({ t, x0: x, x1: x + 14, y0: y - 14, y1: y + 14, conf })
const line = (symbols: OcrSymbol[], text = symbols.map((s) => s.t).join('')): OcrLine => ({
  text, symbols,
  x0: Math.min(...symbols.map((s) => s.x0)), x1: Math.max(...symbols.map((s) => s.x1)),
  y0: Math.min(...symbols.map((s) => s.y0)), y1: Math.max(...symbols.map((s) => s.y1)),
})
const band = (y: number, x0 = 60, x1 = 560): Band => ({ y, top: y - 1, bottom: y + 1, x0, x1 })

describe('rebuildTabText', () => {
  it('rebuilds labels, headings, chords, two-digit frets, repeat counts and line repeats', () => {
    // system 1 (y 100..250): F C G D, heading above; system 2 below
    const bands = [band(100), band(150), band(200), band(250), band(400), band(450), band(500), band(550)]
    const lines: OcrLine[] = [
      line([sym('R', 10, 50), sym('I', 26, 50), sym('F', 42, 50), sym('F', 58, 50), sym('1', 90, 50)], 'RIFF 1'),
      line([sym('F', 20, 100), sym('5', 200, 100)]),
      line([sym('C', 20, 150), sym('1', 100, 150), sym('2', 116, 150), sym('5', 200, 150)]), // "12" then a chord with F5
      line([sym('G', 20, 200), sym('1', 300, 200), sym('(', 316, 200), sym('x', 330, 200), sym('6', 344, 200), sym(')', 358, 200), sym('X', 600, 200), sym('4', 616, 200)]),
      line([sym('D', 20, 250), sym('0', 420, 250)]),
      line([sym('F', 20, 400)]), line([sym('C', 20, 450)]),
      line([sym('G', 20, 500), sym('7', 100, 500), sym('9', 116, 500)]), // "7-9" (a dash between: two notes)
      line([sym('D', 20, 550)]),
    ]
    // line ink: a dash between 7 and 9 on the G line of system 2, none inside "12"
    const lineInk = (b: Band, xa: number) => (b.y === 500 && xa > 110 ? 1 : 0)
    const r = rebuildTabText(bands, lines, lineInk)
    const text = r.text.split('\n')
    expect(text[0]).toBe('RIFF 1')
    expect(text[1].startsWith('F|')).toBe(true)
    expect(text[1]).toMatch(/X4$/) // a line repeat is written after the system's first line
    const song = parseAsciiTab(r.text)
    const t = song.tracks[0]
    expect(t.labels).toEqual(['F', 'C', 'G', 'D'])
    expect(t.bars[0].section).toBe('RIFF 1')
    const seq = t.bars.flatMap((b) => b.beats.map((bt) => bt.notes.map((n) => `${n.string}:${n.fret}`).join('+')))
    // C12, chord F5+C5, G1 ×6, D0 — repeated ×4 (X4) — then G7, G9
    const pass = ['2:12', '1:5+2:5', ...Array(6).fill('3:1'), '4:0']
    expect(seq).toEqual([...pass, ...pass, ...pass, ...pass, '3:7', '3:9'])
  })

  it('reports when no lines were found', () => {
    const r = rebuildTabText([], [])
    expect(r.notes).toBe(0)
    expect(r.warnings[0]).toMatch(/No string lines/)
  })
})
