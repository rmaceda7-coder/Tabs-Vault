/**
 * On-device OCR → tab text. Pure functions (no DOM), unit-tested.
 *
 * The OCR engine is bad at counting dashes, so the dashes are never read: string lines are
 * found from the ink itself (rows of dark pixels: typed dashes or drawn lines), and only the
 * symbols sitting on a line (frets, techniques, repeat counts) are taken from the OCR, by
 * their position. The result is written in the dialect `asciiTab.ts` parses.
 */

/** Binary image: 1 = ink. */
export interface Bitmap {
  width: number
  height: number
  data: Uint8Array
}

export interface OcrSymbol {
  t: string
  x0: number
  y0: number
  x1: number
  y1: number
  conf: number
}

export interface OcrLine {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
  symbols: OcrSymbol[]
}

/** A string line found in the ink. */
export interface Band {
  /** centre row */
  y: number
  /** first and last row of the line's stroke */
  top: number
  bottom: number
  /** where the line's ink starts and ends */
  x0: number
  x1: number
}

// ---------------------------------------------------------------- image side

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}


/** Adaptive threshold (local mean over a window): uneven light on paper photos is fine. */
export function binarize(gray: Uint8Array, width: number, height: number, window = Math.max(15, Math.round(width / 40)), offset = 12): Bitmap {
  // integral image
  const W = width + 1
  const integral = new Float64Array(W * (height + 1))
  for (let y = 0; y < height; y++) {
    let row = 0
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x]
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row
    }
  }
  const r = window >> 1
  const data = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const ya = Math.max(0, y - r), yb = Math.min(height, y + r + 1)
    for (let x = 0; x < width; x++) {
      const xa = Math.max(0, x - r), xb = Math.min(width, x + r + 1)
      const sum = integral[yb * W + xb] - integral[ya * W + xb] - integral[yb * W + xa] + integral[ya * W + xa]
      const mean = sum / ((yb - ya) * (xb - xa))
      const v = gray[y * width + x]
      // dark against its surroundings, and not just paper texture in a bright area
      data[y * width + x] = v < mean - offset && v < 200 ? 1 : 0
    }
  }
  return { width, height, data }
}

/**
 * Removes specks: connected ink blobs smaller than `minArea` pixels (paper grain, noise,
 * dust). Characters at the working scale are hundreds of pixels.
 */
export function despeckle(b: Bitmap, minArea = 24): Bitmap {
  const { width: W, height: H } = b
  const out = new Uint8Array(b.data)
  const seen = new Uint8Array(W * H)
  const stack: number[] = []
  const blob: number[] = []
  for (let start = 0; start < W * H; start++) {
    if (!out[start] || seen[start]) continue
    stack.length = 0
    blob.length = 0
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const p = stack.pop()!
      blob.push(p)
      if (blob.length >= minArea) {
        // big enough: mark the rest of the blob as seen without collecting it
        while (stack.length) {
          const q = stack.pop()!
          const qx = q % W
          for (const n of [q - W, q + W, qx > 0 ? q - 1 : -1, qx < W - 1 ? q + 1 : -1]) {
            if (n >= 0 && n < W * H && out[n] && !seen[n]) { seen[n] = 1; stack.push(n) }
          }
        }
        break
      }
      const px = p % W
      for (const n of [p - W, p + W, px > 0 ? p - 1 : -1, px < W - 1 ? p + 1 : -1]) {
        if (n >= 0 && n < W * H && out[n] && !seen[n]) { seen[n] = 1; stack.push(n) }
      }
    }
    if (blob.length < minArea) for (const p of blob) out[p] = 0
  }
  return { width: W, height: H, data: out }
}

/** Ink per row (fraction of the width). */
export function rowInk(b: Bitmap): Float32Array {
  const out = new Float32Array(b.height)
  for (let y = 0; y < b.height; y++) {
    let n = 0
    const row = y * b.width
    for (let x = 0; x < b.width; x++) n += b.data[row + x]
    out[y] = n / b.width
  }
  return out
}

/**
 * Skew angle in degrees (−maxDeg…maxDeg) that makes rows sharpest: the angle at which
 * horizontal lines line up with pixel rows. Rotate the image by −angle to straighten it.
 */
export function estimateSkew(b: Bitmap, maxDeg = 5, step = 0.25): number {
  const pts: number[] = []
  // sample ink pixels (at most ~40k) for speed
  const total = b.data.reduce((n, v) => n + v, 0)
  const every = Math.max(1, Math.floor(total / 40000))
  let k = 0
  for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) {
    if (b.data[y * b.width + x] && k++ % every === 0) pts.push(x, y)
  }
  let best = 0, bestScore = -1
  for (let deg = -maxDeg; deg <= maxDeg + 1e-9; deg += step) {
    const t = Math.tan((deg * Math.PI) / 180)
    const hist = new Map<number, number>()
    for (let i = 0; i < pts.length; i += 2) {
      const row = Math.round(pts[i + 1] - pts[i] * t)
      hist.set(row, (hist.get(row) ?? 0) + 1)
    }
    let score = 0
    for (const v of hist.values()) score += v * v
    if (score > bestScore + 1e-6 || (Math.abs(score - bestScore) < 1e-6 && Math.abs(deg) < Math.abs(best))) {
      bestScore = score
      best = deg
    }
  }
  return Math.round(best * 100) / 100
}

/**
 * Typical character height: the median height of ink blobs that look like characters
 * (taller than wide-ish, not lines, not specks). 0 when there are too few.
 */
export function glyphHeight(b: Bitmap): number {
  const { width: W, height: H } = b
  const seen = new Uint8Array(W * H)
  const heights: number[] = []
  const stack: number[] = []
  for (let start = 0; start < W * H && heights.length < 600; start++) {
    if (!b.data[start] || seen[start]) continue
    let minX = W, maxX = 0, minY = H, maxY = 0, area = 0
    stack.length = 0
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const p = stack.pop()!
      const x = p % W, y = (p - x) / W
      area++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      for (const n of [p - W, p + W, x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1]) {
        if (n >= 0 && n < W * H && b.data[n] && !seen[n]) { seen[n] = 1; stack.push(n) }
      }
    }
    const h = maxY - minY + 1, w = maxX - minX + 1
    if (h >= 8 && h < H * 0.2 && w < h * 1.5 && area > 20) heights.push(h)
  }
  if (heights.length < 5) return 0
  heights.sort((a, c) => a - c)
  return heights[heights.length >> 1]
}

/**
 * The gap to bridge inside a string line: about three times the usual white gap between typed
 * dashes, measured on the inkiest rows, so the line also bridges one character. It grows with
 * the font size (short tabs are enlarged a lot), never below 1/120 of the width.
 */
export function dashGap(b: Bitmap, ink = rowInk(b)): number {
  const rows = [...ink.keys()].filter((y) => ink[y] > 0.12).sort((a, c) => ink[c] - ink[a]).slice(0, 40)
  const gaps: number[] = []
  for (const y of rows) {
    const row = y * b.width
    let last = -1
    for (let x = 0; x < b.width; x++) {
      if (!b.data[row + x]) continue
      if (last >= 0 && x - last > 1 && x - last < b.width / 10) gaps.push(x - last - 1)
      last = x
    }
  }
  // at least ~0.6 of a character's height: bridges a digit's hole or "(x6)", not 3 spaces
  const base = Math.max(4, Math.round(b.width / 120), Math.round(glyphHeight(b) * 0.6))
  if (gaps.length < 10) return base
  gaps.sort((a, c) => a - c)
  const typical = gaps[Math.floor(gaps.length * 0.5)]
  // a line must also bridge one character (a digit's hole, the gaps in "(x12)"), ≈ 3 dash gaps
  return Math.max(base, Math.min(Math.round(b.width / 20), typical * 3))
}

/**
 * String lines: bands of rows whose ink is a long horizontal run (dashes or a drawn line).
 * Each row's longest run is measured allowing small gaps (the gaps between typed dashes),
 * so text rows (letters, digits) do not count.
 */
export function findBands(b: Bitmap, minLength = 0.25): Band[] {
  const ink = rowInk(b)
  const maxGap = dashGap(b, ink)
  const longest = new Int32Array(b.height)
  const spanStart = new Int32Array(b.height)
  const spanEnd = new Int32Array(b.height)
  for (let y = 0; y < b.height; y++) {
    if (ink[y] < 0.04) continue
    const row = y * b.width
    let bestLen = 0, bestA = 0, bestB = 0
    let a = -1, last = -1, count = 0
    for (let x = 0; x < b.width; x++) {
      if (!b.data[row + x]) continue
      if (a < 0 || x - last > maxGap) {
        if (a >= 0 && last - a > bestLen && count > (last - a) * 0.35) { bestLen = last - a; bestA = a; bestB = last }
        a = x
        count = 0
      }
      last = x
      count++
    }
    if (a >= 0 && last - a > bestLen && count > (last - a) * 0.35) { bestLen = last - a; bestA = a; bestB = last }
    longest[y] = bestLen
    spanStart[y] = bestA
    spanEnd[y] = bestB
  }
  const need = b.width * minLength
  const bands: Band[] = []
  let y = 0
  while (y < b.height) {
    if (longest[y] < need) { y++; continue }
    let y1 = y
    while (y1 + 1 < b.height && longest[y1 + 1] >= need) y1++
    // the row with the longest run in the band gives its extent
    let best = y
    for (let k = y; k <= y1; k++) if (longest[k] > longest[best]) best = k
    bands.push({ y: (y + y1) / 2, top: y, bottom: y1, x0: spanStart[best], x1: spanEnd[best] })
    y = y1 + 1
  }
  // merge bands much closer than the usual string spacing (a thick stroke split in two);
  // drop page borders
  const kept = bands.filter((bd) => !(bd.x0 <= 2 && bd.x1 >= b.width - 3))
  const spacing = median(kept.slice(1).map((bd, i) => bd.y - kept[i].y))
  const mergeBelow = Math.max(4, spacing * 0.3)
  const merged: Band[] = []
  for (const band of kept) {
    const prev = merged[merged.length - 1]
    if (prev && band.y - prev.y < mergeBelow) {
      prev.y = (prev.y + band.y) / 2
      prev.bottom = band.bottom
      prev.x0 = Math.min(prev.x0, band.x0)
      prev.x1 = Math.max(prev.x1, band.x1)
    } else merged.push({ ...band })
  }
  return merged
}

/**
 * Erases the string lines (staff-line removal): a line pixel is cleared unless something
 * crosses the line there (a digit or letter has ink just above or below the stroke). The OCR
 * then sees isolated characters instead of characters glued to dashes.
 */
export function removeBands(b: Bitmap, bands: Band[]): Bitmap {
  const out = new Uint8Array(b.data)
  const W = b.width
  const gaps = bands.slice(1).map((bd, i) => bd.y - bands[i].y).filter((g) => g > 0)
  // how far above/below the line a character reaches (≈ half a text line)
  const reach = Math.max(6, Math.round(median(gaps) * 0.35) || 15)
  for (const band of bands) {
    const thick = band.bottom - band.top + 1
    const pad = Math.max(1, Math.round(thick / 2))
    const top = Math.max(0, band.top - pad)
    const bottom = Math.min(b.height - 1, band.bottom + pad)
    const upA = Math.max(0, top - reach), upB = Math.max(0, top - 2)
    const dnA = Math.min(b.height - 1, bottom + 2), dnB = Math.min(b.height - 1, bottom + reach)
    // columns that belong to a character: ink above or below the stroke, within reach
    const x0 = Math.max(0, band.x0 - 2), x1 = Math.min(W - 1, band.x1 + 2)
    const glyph = new Uint8Array(x1 - x0 + 1)
    for (let x = x0; x <= x1; x++) {
      let ink = 0
      for (let y = upA; y <= upB && !ink; y++) ink = b.data[y * W + x]
      for (let y = dnA; y <= dnB && !ink; y++) ink = b.data[y * W + x]
      glyph[x - x0] = ink
    }
    for (let x = x0; x <= x1; x++) {
      // keep a 1-pixel margin around character columns
      const i = x - x0
      if (glyph[i] || glyph[i - 1] || glyph[i + 1]) continue
      for (let y = top; y <= bottom; y++) out[y * W + x] = 0
    }
  }
  return { width: b.width, height: b.height, data: out }
}

/** Clears long vertical strokes near the left and right edges (screenshot or page borders). */
export function removeEdgeBorders(b: Bitmap): Bitmap {
  const out = new Uint8Array(b.data)
  const W = b.width, H = b.height
  const margin = Math.max(4, Math.round(W * 0.03))
  for (const x of [...Array(margin).keys(), ...Array.from({ length: margin }, (_, i) => W - 1 - i)]) {
    let n = 0
    for (let y = 0; y < H; y++) n += b.data[y * W + x]
    if (n > H * 0.5) for (let y = 0; y < H; y++) out[y * W + x] = 0
  }
  return { width: W, height: H, data: out }
}

// ---------------------------------------------------------------- text side


/** Groups bands into systems: a gap much larger than the usual string spacing starts a new one. */
export function groupSystems(bands: Band[]): Band[][] {
  if (!bands.length) return []
  const gaps = bands.slice(1).map((b, i) => b.y - bands[i].y)
  const g = median(gaps.filter((x) => x > 0)) || 1
  const systems: Band[][] = [[bands[0]]]
  for (let i = 1; i < bands.length; i++) {
    if (gaps[i - 1] > g * 1.3) systems.push([])
    systems[systems.length - 1].push(bands[i])
  }
  return systems
}

const NOTE_LABEL = /^[A-Ga-g][#b]?$/

interface Token {
  /** horizontal centre */
  x: number
  /** right edge */
  x1: number
  /** text written in the tab */
  text: string
  kind: 'fret' | 'bar'
}

/** Symbols that sit on one band, left to right. */
function symbolsOn(band: Band, all: OcrSymbol[], half: number): OcrSymbol[] {
  return all
    .filter((s) => Math.abs((s.y0 + s.y1) / 2 - band.y) <= half)
    .sort((a, b) => a.x0 - b.x0)
}

const isDigit = (t: string) => /^\d$/.test(t)

/** Fraction of columns in [x0, x1] that have line ink on the band (from the image before the
 * lines were erased). Tells "10" (no dash between) from "1-0" (two notes). */
export type LineInk = (band: Band, x0: number, x1: number) => number

/** Letters the OCR gives for digits sitting on a string line. */
const DIGIT_LOOKALIKE: Record<string, string> = { T: '7', O: '0', o: '0', Q: '0', D: '0', S: '5', '§': '5', $: '5', B: '8', Z: '2', z: '2', g: '9', q: '9', G: '6', l: '1', I: '1', i: '1', '!': '1' }

/** Reads "(x6)", "(6)", "(%9)", "(29)" (x read as a digit) at on[j] === '('. */
function readParen(on: OcrSymbol[], j: number): { count?: number; ghost?: number; next: number } {
  let k = j + 1
  let inner = ''
  while (k < on.length && on[k].t !== ')' && inner.length < 4) { inner += on[k].t; k++ }
  const next = k < on.length && on[k].t === ')' ? k + 1 : k
  const digits = inner.replace(/\D/g, '')
  if (!digits) return { next }
  if (/^[xX×%*]/.test(inner)) return { count: Number(digits), next }
  const n = Number(digits)
  if (digits.length === 2 && n > 24) return { count: Number(digits[1]), next } // "(29)" = "(x9)"
  if (inner.length > digits.length) return { count: n, next } // a mangled x before the digits
  return { ghost: n, next }
}

/** Reads frets, techniques and repeat counts on one string line. */
function readBandTokens(syms: OcrSymbol[], band: Band, digitW: number, lineInk?: LineInk): { label?: string; tokens: Token[]; lineRepeat?: number } {
  const unit = Math.max(digitW, 1)
  const before = syms.filter((s) => s.x1 < band.x0 + unit * 0.3)
  const after = syms.filter((s) => s.x0 > band.x1 + unit * 0.8)
  const on = syms.filter((s) => !before.includes(s) && !after.includes(s))
  // a string name written one space from its line can fall inside the line's span: a note
  // letter that starts the line is its name, not a fret (decided before the digit look-alikes)
  if (on.length && /^[A-Ga-g]$/.test(on[0].t) && on[0].x0 - band.x0 < unit * 0.8 && !before.some((s) => /^[A-Ga-g]$/.test(s.t[0] ?? ''))) {
    const first = on.shift()!
    before.push(first)
    if (on[0] && /^[#b]$/.test(on[0].t) && on[0].x0 - first.x1 < unit * 0.5) before.push(on.shift()!)
  }

  // label: the last note-letter written before the line starts
  const letters = before.filter((s) => NOTE_LABEL.test(s.t) || /^[A-Ga-g]$/.test(s.t[0] ?? ''))
  const labelSym = letters[letters.length - 1]
  const accidental = labelSym && before.find((s) => s.x0 >= labelSym.x1 - 1 && /^[#b]$/.test(s.t) && s.x0 - labelSym.x1 < unit * 0.5)
  const label = labelSym ? labelSym.t[0] + (/^[#b]$/.test(labelSym.t[1] ?? '') ? labelSym.t[1] : accidental ? accidental.t : '') : undefined

  // "X4" after the line
  const tail = after.map((s) => s.t).join('')
  const rep = /[xX×]\s*(\d{1,2})/.exec(tail)
  const lineRepeat = rep ? Number(rep[1]) : undefined

  const tokens: Token[] = []
  let i = 0
  const near = (a: OcrSymbol, b: OcrSymbol, f: number) => b.x0 - a.x1 < unit * f
  // the OCR's letter-for-digit mix-ups, on the line only
  const on2 = on.map((s) => (DIGIT_LOOKALIKE[s.t] && s.y1 - s.y0 > unit * 0.9 ? { ...s, t: DIGIT_LOOKALIKE[s.t] } : s))
  while (i < on2.length) {
    const s = on2[i]
    if (s.t === '|' || (s.t === '1' && s.y1 - s.y0 > unit * 2.6)) {
      tokens.push({ x: (s.x0 + s.x1) / 2, x1: s.x1, text: '|', kind: 'bar' })
      i++
      continue
    }
    if (s.t === '(') {
      const p = readParen(on2, i)
      const prev = tokens[tokens.length - 1]
      // "(…)" right against a fret is its repeat count ("1(8)" as the creator writes it);
      // standing alone it is a ghost note ("--(5)--")
      const attached = prev?.kind === 'fret' && !/\(x/.test(prev.text) && s.x0 - prev.x1 < unit * 0.9
      const count = p.count ?? (attached ? p.ghost : undefined)
      if (attached && count && count >= 2 && count <= 32) {
        prev.text += `(x${count})`
      } else if (!attached && p.ghost !== undefined && p.ghost <= 24) {
        tokens.push({ x: (s.x0 + s.x1) / 2, x1: s.x1, text: `(${p.ghost})`, kind: 'fret' })
      }
      i = p.next
      continue
    }
    if (isDigit(s.t)) {
      // one or two digits make a fret ("12"); a third digit is a new note
      let text = s.t
      let x0 = s.x0
      let x1 = s.x1
      let j = i + 1
      const nx = on2[j]
      if (nx && isDigit(nx.t)) {
        const centres = (nx.x0 + nx.x1) / 2 - (s.x0 + s.x1) / 2
        const pairWidth = Math.max(nx.x1, s.x1) - Math.min(nx.x0, s.x0)
        if (pairWidth < unit * 1.3) {
          // two glyphs where one digit is ("17" for a 7): keep the wider one
          const keep = nx.x1 - nx.x0 >= s.x1 - s.x0 ? nx : s
          text = keep.t
          x0 = Math.min(s.x0, nx.x0)
          x1 = Math.max(s.x1, nx.x1)
          j++
        } else if (
          Number(text + nx.t) <= 24 && text !== '0' &&
          (lineInk ? nx.x0 - s.x1 < unit * 1.5 && lineInk(band, s.x1 + 1, nx.x0 - 1) < 0.34 : centres < unit * 1.6)
        ) {
          // a two-digit fret ("12"): no dash between the digits (separate notes always have
          // one); without the image, the digits of one number sit one character apart
          text += nx.t
          x1 = nx.x1
          j++
        }
      }
      // techniques written right after the fret
      while (j < on2.length && near(on2[j - 1], on2[j], 0.6) && /^[hpbHPB/\\~]$/.test(on2[j].t)) {
        text += on2[j].t === '~' ? '~' : on2[j].t.toLowerCase()
        j++
      }
      tokens.push({ x: (x0 + x1) / 2, x1, text, kind: 'fret' })
      i = j
      continue
    }
    if ((s.t === 'x' || s.t === 'X') && s.conf >= 70) {
      tokens.push({ x: (s.x0 + s.x1) / 2, x1: s.x1, text: 'x', kind: 'fret' })
      i++
      continue
    }
    // anything else on the line (dash remains, noise) is skipped: the line itself is known
    i++
  }
  return { label, tokens, lineRepeat }
}

export interface OcrResult {
  text: string
  systems: number
  notes: number
  warnings: string[]
}

/**
 * Builds tab text from the string lines found in the ink and the OCR symbols.
 * `lines` are OCR text lines (for headings and other writing).
 */
export function rebuildTabText(bands: Band[], lines: OcrLine[], lineInk?: LineInk): OcrResult {
  const warnings: string[] = []
  const systems = groupSystems(bands)
  if (!systems.length) {
    return { text: '', systems: 0, notes: 0, warnings: ['No string lines found in the photo. Use a sharp, straight photo of the tab, or type it next to the photo.'] }
  }
  const allSymbols = lines.flatMap((l) => l.symbols)
  const digitW = median(allSymbols.filter((s) => isDigit(s.t)).map((s) => s.x1 - s.x0)) || 10
  const spacing = median(systems.flatMap((sys) => sys.slice(1).map((b, i) => b.y - sys[i].y))) || digitW * 3
  const half = Math.min(spacing * 0.48, digitW * 2.2)

  const counts = new Map<number, number>()
  for (const s of systems) counts.set(s.length, (counts.get(s.length) ?? 0) + 1)
  const strings = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
  if (systems.some((s) => s.length !== strings)) warnings.push(`Some systems did not show ${strings} string lines; check them against the photo.`)

  // each symbol belongs to the closest string line only
  const nearestBand = (sym: OcrSymbol) => {
    const cy = (sym.y0 + sym.y1) / 2
    let best = bands[0]
    for (const bd of bands) if (Math.abs(bd.y - cy) < Math.abs(best.y - cy)) best = bd
    return best
  }
  const onAnyBand = (l: OcrLine) => bands.some((b) => Math.abs((l.y0 + l.y1) / 2 - b.y) <= half)
  const textLines = lines.filter((l) => !onAnyBand(l) && /[A-Za-z0-9]/.test(l.text))

  const out: string[] = []
  let notes = 0
  let prevBottom = -Infinity
  systems.forEach((sys) => {
    const top = sys[0].y - spacing * 0.5
    // writing above this system (and below the previous one): headings
    const heads = textLines.filter((l) => (l.y0 + l.y1) / 2 > prevBottom && (l.y0 + l.y1) / 2 < top)
    if (out.length) out.push('')
    for (const h of heads) out.push(h.text.trim())
    prevBottom = sys[sys.length - 1].y + spacing * 0.5

    const read = sys.map((band) => readBandTokens(symbolsOn(band, allSymbols, half).filter((sym) => nearestBand(sym) === band), band, digitW, lineInk))
    // columns: tokens from all strings, clustered by x (a chord shares one column)
    const flat = read.flatMap((r, si) => r.tokens.map((t) => ({ ...t, si })))
      .sort((a, b) => a.x - b.x)
    const cols: { x: number; items: typeof flat }[] = []
    for (const t of flat) {
      const c = cols[cols.length - 1]
      if (c && t.x - c.x < digitW * 0.8 && !c.items.some((o) => o.si === t.si)) c.items.push(t)
      else cols.push({ x: t.x, items: [t] })
    }
    const rows = read.map(() => [] as string[])
    for (const c of cols) {
      const bar = c.items.filter((t) => t.kind === 'bar').length
      if (bar && bar < Math.ceil(sys.length / 2)) continue // a stray '|'
      const w = Math.max(...c.items.map((t) => t.text.length))
      rows.forEach((row, si) => {
        const t = c.items.find((o) => o.si === si)
        const cell = bar ? '|' : t ? t.text : ''
        row.push(bar ? '|' : '--' + cell.padEnd(w, '-'))
        if (t && t.kind === 'fret') notes++
      })
    }
    read.forEach((r, si) => {
      const label = r.label ?? ''
      let line = `${label}|${rows[si].join('')}--`
      if (si === 0 && Math.max(...read.map((x) => x.lineRepeat ?? 1)) > 1) line += `   X${Math.max(...read.map((x) => x.lineRepeat ?? 1))}`
      out.push(line)
    })
    if (read.some((r) => !r.label) && read.some((r) => r.label)) warnings.push('Some string names could not be read; check the tuning.')
  })
  // writing below the last system
  const tail = textLines.filter((l) => (l.y0 + l.y1) / 2 > prevBottom)
  if (tail.length) out.push('', ...tail.map((l) => l.text.trim()))
  if (!notes) warnings.push('String lines were found, but no fret numbers could be read.')
  return { text: out.join('\n'), systems: systems.length, notes, warnings }
}
