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
  /** for curved or folded lines: the line's centre (x, y) along its length, sorted by x */
  pts?: [number, number][]
}

/** The line's centre row at x (follows curves and folds when the line was tracked). */
export function bandY(band: Band, x: number): number {
  const p = band.pts
  if (!p || p.length === 0) return band.y
  if (x <= p[0][0]) return p[0][1]
  if (x >= p[p.length - 1][0]) return p[p.length - 1][1]
  let i = 1
  while (p[i][0] < x) i++
  const [xa, ya] = p[i - 1], [xb, yb] = p[i]
  return ya + ((yb - ya) * (x - xa)) / (xb - xa || 1)
}

// ---------------------------------------------------------------- image side

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}


/**
 * The page in a photo: blocks that are bright and nearly colourless (paper), the largest
 * connected region of them, holes filled. Everything else (a wooden table, a hand, the floor)
 * is outside. Returns 1 per pixel inside the page. A plain screenshot is all page.
 */
export function paperMask(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, block = Math.max(8, Math.round(Math.max(width, height) / 160))): Uint8Array {
  const bw = Math.ceil(width / block), bh = Math.ceil(height / block)
  const paper = new Uint8Array(bw * bh)
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let r = 0, g = 0, b = 0, n = 0
    for (let y = by * block; y < Math.min(height, (by + 1) * block); y += 2) for (let x = bx * block; x < Math.min(width, (bx + 1) * block); x += 2) {
      const i = (y * width + x) * 4
      r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; n++
    }
    r /= n; g /= n; b /= n
    const max = Math.max(r, g, b), min = Math.min(r, g, b)
    const sat = max ? (max - min) / max : 0
    paper[by * bw + bx] = max > 110 && sat < 0.28 ? 1 : 0
  }
  // largest connected paper region
  const label = new Int32Array(bw * bh)
  let bestLabel = 0, bestSize = 0, next = 0
  for (let i = 0; i < bw * bh; i++) {
    if (!paper[i] || label[i]) continue
    next++
    let size = 0
    const stack = [i]
    label[i] = next
    while (stack.length) {
      const p = stack.pop()!
      size++
      const px = p % bw
      for (const q of [p - bw, p + bw, px > 0 ? p - 1 : -1, px < bw - 1 ? p + 1 : -1]) {
        if (q >= 0 && q < bw * bh && paper[q] && !label[q]) { label[q] = next; stack.push(q) }
      }
    }
    if (size > bestSize) { bestSize = size; bestLabel = next }
  }
  const page = new Uint8Array(bw * bh)
  for (let i = 0; i < bw * bh; i++) page[i] = label[i] === bestLabel ? 1 : 0
  // fill holes (heavy writing, a photo inside the page): outside = reachable from the border
  const outside = new Uint8Array(bw * bh)
  const stack: number[] = []
  for (let x = 0; x < bw; x++) for (const y of [0, bh - 1]) { const i = y * bw + x; if (!page[i] && !outside[i]) { outside[i] = 1; stack.push(i) } }
  for (let y = 0; y < bh; y++) for (const x of [0, bw - 1]) { const i = y * bw + x; if (!page[i] && !outside[i]) { outside[i] = 1; stack.push(i) } }
  while (stack.length) {
    const p = stack.pop()!
    const px = p % bw
    for (const q of [p - bw, p + bw, px > 0 ? p - 1 : -1, px < bw - 1 ? p + 1 : -1]) {
      if (q >= 0 && q < bw * bh && !page[q] && !outside[q]) { outside[q] = 1; stack.push(q) }
    }
  }
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const by = Math.floor(y / block)
    for (let x = 0; x < width; x++) mask[y * width + x] = outside[by * bw + Math.floor(x / block)] ? 0 : 1
  }
  return mask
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
  // page borders: full-width lines, or lines hugging the top/bottom edge of the image
  const edge = Math.max(4, b.height * 0.01)
  const kept = bands.filter((bd) => !(bd.x0 <= 2 && bd.x1 >= b.width - 3) && bd.y > edge && bd.y < b.height - edge)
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
 * String lines that may be curved, tilted or folded (paper photos): each vertical strip of the
 * page gives the rows where a line runs (most of the strip's width is ink), and these are
 * linked strip to strip. All lines in a strip may move together (a crease shifts the whole
 * right half of a page), so each strip first finds the common vertical shift that best lines
 * up the tracked lines with its rows, then matches line to row.
 */
export function trackLines(b: Bitmap, maxGap = dashGap(b)): Band[] {
  const W = b.width, H = b.height
  const strips = Math.max(8, Math.min(48, Math.round(W / 90)))
  const sw = W / strips
  type Peak = { y: number; top: number; bottom: number }
  const peaks: Peak[][] = []
  for (let s = 0; s < strips; s++) {
    const xa = Math.round(s * sw), xb = Math.round((s + 1) * sw)
    const need = (xb - xa) * 0.6
    const list: Peak[] = []
    let start = -1
    for (let y = 0; y <= H; y++) {
      // longest run of ink in this strip's row, small gaps (between typed dashes) bridged,
      // and dense enough not to be scattered text
      let best = 0
      if (y < H) {
        const row = y * W
        let a = -1, last = -1, count = 0
        for (let x = xa; x < xb; x++) {
          if (!b.data[row + x]) continue
          if (a < 0 || x - last > maxGap) {
            if (a >= 0 && last - a + 1 > best && count > (last - a + 1) * 0.35) best = last - a + 1
            a = x; count = 0
          }
          last = x; count++
        }
        if (a >= 0 && last - a + 1 > best && count > (last - a + 1) * 0.35) best = last - a + 1
      }
      if (y < H && best >= need) { if (start < 0) start = y }
      else if (start >= 0) {
        // a line stroke, not a blob (thick dark areas are not lines)
        if (y - start <= Math.max(6, H / 150)) list.push({ y: (start + y - 1) / 2, top: start, bottom: y - 1 })
        start = -1
      }
    }
    peaks.push(list)
  }
  const gaps = peaks.flatMap((l) => l.slice(1).map((p, i) => p.y - l[i].y)).filter((g) => g > 3)
  const spacing = median(gaps) || 20
  const tol = Math.max(3, spacing * 0.3)

  type Track = { pts: [number, number][]; tops: number[]; bottoms: number[]; last: number; lastStrip: number }
  const tracks: Track[] = []
  for (let s = 0; s < strips; s++) {
    const cx = (s + 0.5) * sw
    // lines stay alive across a gap (a crease, a smudge) of up to 8 strips
    const live = tracks.filter((t) => s - t.lastStrip <= 8)
    const ps = peaks[s]
    // common move of all live lines towards this strip's rows: a shift (a fold can move the
    // page by more than one line spacing; a wrong whole-line shift leaves an edge line of each
    // staff unmatched, so the true one still costs least) and a small stretch (curled paper
    // spreads the lines apart, like perspective)
    let shift = 0, stretch = 1
    const mid = live.length ? live.reduce((n, t) => n + t.last, 0) / live.length : 0
    const move = (y: number) => mid + (y - mid) * stretch + shift
    if (live.length && ps.length) {
      let best = Infinity
      const range = Math.round(spacing * 2.2)
      for (const a of [0.94, 0.96, 0.98, 1, 1.02, 1.04, 1.06]) for (let d = -range; d <= range; d++) {
        let cost = 0
        for (const t of live) {
          const yy = mid + (t.last - mid) * a + d
          let m = tol
          for (const p of ps) { const e = Math.abs(yy - p.y); if (e < m) m = e }
          cost += m
        }
        cost += Math.abs(d) * 0.01 + Math.abs(a - 1) * 2 // prefer no move on ties
        // evenly spaced lines also match when shifted by a whole spacing; a jump that big must
        // clearly line up better (a real fold), or faint strips zigzag from line to line
        if (Math.abs(d) > tol) cost += live.length * tol * 0.3
        if (cost < best) { best = cost; shift = d; stretch = a }
      }
    }
    // match lines to rows keeping their top-to-bottom order (lines on paper never cross):
    // an alignment of the two sorted lists, skipping a line or a row costs `tol`
    const L = [...live].sort((a, c) => move(a.last) - move(c.last))
    const nL = L.length, nP = ps.length
    const D = Array.from({ length: nL + 1 }, () => new Float64Array(nP + 1))
    for (let i = 1; i <= nL; i++) D[i][0] = i * tol
    for (let j = 1; j <= nP; j++) D[0][j] = j * tol
    for (let i = 1; i <= nL; i++) for (let j = 1; j <= nP; j++) {
      const e = Math.abs(move(L[i - 1].last) - ps[j - 1].y)
      D[i][j] = Math.min(D[i - 1][j] + tol, D[i][j - 1] + tol, e <= tol ? D[i - 1][j - 1] + e : Infinity)
    }
    const used = new Set<number>()
    const done = new Set<Track>()
    for (let i = nL, j = nP; i > 0 && j > 0;) {
      const e = Math.abs(move(L[i - 1].last) - ps[j - 1].y)
      if (e <= tol && Math.abs(D[i][j] - (D[i - 1][j - 1] + e)) < 1e-9) {
        const t = L[i - 1], p = ps[j - 1]
        done.add(t); used.add(j - 1)
        t.pts.push([cx, p.y]); t.tops.push(p.y - p.top); t.bottoms.push(p.bottom - p.y)
        t.last = p.y; t.lastStrip = s
        i--; j--
      } else if (Math.abs(D[i][j] - (D[i - 1][j] + tol)) < 1e-9) i--
      else j--
    }
    // lines that just missed this strip keep moving with the page
    for (const t of live) if (!done.has(t)) t.last = move(t.last)
    ps.forEach((p, j) => {
      if (!used.has(j)) tracks.push({ pts: [[cx, p.y]], tops: [p.y - p.top], bottoms: [p.bottom - p.y], last: p.y, lastStrip: s })
    })
  }

  const bands: Band[] = []
  for (const t of tracks) {
    const span = t.pts[t.pts.length - 1][0] - t.pts[0][0] + sw
    if (span < W * 0.25 || t.pts.length < 3) continue
    // a printed line is seen in most strips along its length; a path through scribbles is not
    if (t.pts.length < (span / sw) * 0.55) continue
    const y = median(t.pts.map((p) => p[1]))
    const up = Math.ceil(median(t.tops)), dn = Math.ceil(median(t.bottoms))
    // exact ends: walk along the line from its first/last strip while the ink continues
    const inkNear = (x: number) => {
      const c = Math.round(bandY({ y, top: 0, bottom: 0, x0: 0, x1: 0, pts: t.pts }, x))
      for (let yy = Math.max(0, c - up - 1); yy <= Math.min(H - 1, c + dn + 1); yy++) if (b.data[yy * W + x]) return true
      return false
    }
    let x0 = Math.round(t.pts[0][0]), x1 = Math.round(t.pts[t.pts.length - 1][0])
    for (let x = x0, miss = 0; x >= 0 && miss <= maxGap; x--) { if (inkNear(x)) { x0 = x; miss = 0 } else miss++ }
    for (let x = x1, miss = 0; x < W && miss <= maxGap; x++) { if (inkNear(x)) { x1 = x; miss = 0 } else miss++ }
    if ((x0 <= 2 && x1 >= W - 3) || y < Math.max(4, H * 0.01) || y > H - Math.max(4, H * 0.01)) continue // page border
    bands.push({ y, top: Math.round(y - up), bottom: Math.round(y + dn), x0, x1, pts: t.pts })
  }
  return cleanTracked(bands.sort((a, c) => a.y - c.y))
}

/**
 * Tracked lines minus leftovers: pieces much shorter than the page's main lines (a fold, a
 * smudge) and duplicates that run along a longer line at about the same height.
 */
export function cleanTracked(bands: Band[]): Band[] {
  if (bands.length < 2) return bands
  const len = (b: Band) => b.x1 - b.x0
  const maxLen = Math.max(...bands.map(len))
  const long = bands.filter((b) => len(b) >= maxLen * 0.4)
  const gaps = long.slice(1).map((b, i) => b.y - long[i].y).filter((g) => g > 0)
  const spacing = median(gaps) || 20
  return long.filter((b) => !long.some((o) => {
    if (o === b || len(o) <= len(b)) return false
    const xa = Math.max(o.x0, b.x0), xb = Math.min(o.x1, b.x1)
    if (xb <= xa) return false
    const mid = (xa + xb) / 2
    return Math.abs(bandY(o, mid) - bandY(b, mid)) < spacing * 0.4
  }))
}

/**
 * Erases the string lines (staff-line removal): a line pixel is cleared unless something
 * crosses the line there (a digit or letter has ink just above or below the stroke). The OCR
 * then sees isolated characters instead of characters glued to dashes.
 */
export function removeBands(b: Bitmap, bands: Band[], reachFactor = 0.35): Bitmap {
  const out = new Uint8Array(b.data)
  const W = b.width
  const gaps = bands.slice(1).map((bd, i) => bd.y - bands[i].y).filter((g) => g > 0)
  // how far above/below the line a character reaches (≈ half a text line)
  const reach = Math.max(6, Math.round(median(gaps) * reachFactor) || 15)
  // pixels that belong to any line's stroke do not count as a character crossing a line
  const lineMask = new Uint8Array(W * b.height)
  for (const band of bands) {
    const half = Math.ceil((band.bottom - band.top + 1) / 2) + 1
    for (let x = Math.max(0, band.x0 - 2); x <= Math.min(W - 1, band.x1 + 2); x++) {
      const c = Math.round(bandY(band, x))
      for (let y = Math.max(0, c - half); y <= Math.min(b.height - 1, c + half); y++) lineMask[y * W + x] = 1
    }
  }
  const glyphInk = (i: number) => b.data[i] && !lineMask[i]
  for (const band of bands) {
    const thick = band.bottom - band.top + 1
    const pad = Math.max(1, Math.round(thick / 2))
    const half = Math.ceil(thick / 2) + pad
    // columns that belong to a character: ink above or below the stroke, within reach
    const x0 = Math.max(0, band.x0 - 2), x1 = Math.min(W - 1, band.x1 + 2)
    const glyph = new Uint8Array(x1 - x0 + 1)
    const centre = new Int32Array(x1 - x0 + 1)
    for (let x = x0; x <= x1; x++) {
      const c = Math.round(bandY(band, x))
      centre[x - x0] = c
      const top = c - half, bottom = c + half
      const upA = Math.max(0, top - reach), upB = Math.max(0, top - 2)
      const dnA = Math.min(b.height - 1, bottom + 2), dnB = Math.min(b.height - 1, bottom + reach)
      let ink = 0
      for (let y = upA; y <= upB && !ink; y++) ink = glyphInk(y * W + x) ? 1 : 0
      for (let y = dnA; y <= dnB && !ink; y++) ink = glyphInk(y * W + x) ? 1 : 0
      glyph[x - x0] = ink
    }
    for (let x = x0; x <= x1; x++) {
      // keep a 1-pixel margin around character columns
      const i = x - x0
      if (glyph[i] || glyph[i - 1] || glyph[i + 1]) continue
      const c = centre[i]
      for (let y = Math.max(0, c - half); y <= Math.min(b.height - 1, c + half); y++) out[y * W + x] = 0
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

/** Clears vertical strokes longer than `minLen` (a paper crease, a page edge), anywhere. */
export function removeLongVerticals(b: Bitmap, minLen: number): Bitmap {
  const out = new Uint8Array(b.data)
  const W = b.width, H = b.height
  for (let x = 0; x < W; x++) {
    let start = -1, gap = 0
    for (let y = 0; y <= H; y++) {
      const ink = y < H && (b.data[y * W + x] || (x > 0 && b.data[y * W + x - 1]) || (x < W - 1 && b.data[y * W + x + 1]))
      if (ink) { if (start < 0) start = y; gap = 0; continue }
      if (start >= 0 && ++gap > 3) {
        const end = y - gap
        if (end - start >= minLen) for (let k = start; k <= end; k++) out[k * W + x] = 0
        start = -1
        gap = 0
      }
    }
  }
  return { width: W, height: H, data: out }
}

export interface Box { x0: number; y0: number; x1: number; y1: number; area: number }

/** Connected ink blobs (8-connected) with at least `minArea` pixels. */
export function components(b: Bitmap, minArea = 12): Box[] {
  const W = b.width, H = b.height
  const seen = new Uint8Array(W * H)
  const out: Box[] = []
  const stack: number[] = []
  for (let i = 0; i < W * H; i++) {
    if (!b.data[i] || seen[i]) continue
    let x0 = W, y0 = H, x1 = 0, y1 = 0, area = 0
    stack.length = 0
    stack.push(i)
    seen[i] = 1
    while (stack.length) {
      const p = stack.pop()!
      const x = p % W, y = (p - x) / W
      area++
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const q = ny * W + nx
        if (b.data[q] && !seen[q]) { seen[q] = 1; stack.push(q) }
      }
    }
    if (area >= minArea) out.push({ x0, y0, x1, y1, area })
  }
  return out
}

/** A run of handwritten characters on one string line ("12", "2(x12)"), to be read as one. */
export interface GlyphToken { band: Band; x0: number; y0: number; x1: number; y1: number }

/**
 * Groups ink blobs into tokens per string line: blobs near a line (within ~half the line
 * spacing) are assigned to the closest one; blobs that overlap horizontally merge (a broken
 * digit, an "i" dot); neighbours closer than ~half a character join one token.
 */
export function glyphTokens(blobs: Box[], bands: Band[]): GlyphToken[] {
  if (!bands.length) return []
  const gaps = bands.slice(1).map((bd, i) => bd.y - bands[i].y).filter((g) => g > 0)
  const spacing = median(gaps) || 40
  const sized = blobs.filter((bx) => bx.y1 - bx.y0 >= spacing * 0.15 && bx.y1 - bx.y0 <= spacing * 1.6 && bx.x1 - bx.x0 <= spacing * 2)
  const charH = median(sized.map((bx) => bx.y1 - bx.y0)) || spacing * 0.6
  const per = new Map<Band, Box[]>()
  for (const bx of sized) {
    const cx = (bx.x0 + bx.x1) / 2, cy = (bx.y0 + bx.y1) / 2
    let best: Band | null = null, bestD = Infinity
    for (const bd of bands) {
      // only ink inside the staff: string names written before it ("F C G D") are not notes
      if (cx < bd.x0 + charH * 0.2 || cx > bd.x1 + charH) continue
      const d = Math.abs(bandY(bd, cx) - cy)
      if (d < bestD) { bestD = d; best = bd }
    }
    if (best && bestD <= spacing * 0.5) {
      if (!per.has(best)) per.set(best, [])
      per.get(best)!.push(bx)
    }
  }
  const tokens: GlyphToken[] = []
  for (const [band, list] of per) {
    list.sort((a, c) => a.x0 - c.x0)
    let cur: GlyphToken | null = null
    for (const bx of list) {
      // handwritten numbers have wider gaps inside them than print ("1 2" for 12)
      if (cur && bx.x0 - cur.x1 < charH * 0.45) {
        cur.x1 = Math.max(cur.x1, bx.x1); cur.y0 = Math.min(cur.y0, bx.y0); cur.y1 = Math.max(cur.y1, bx.y1)
      } else {
        if (cur) tokens.push(cur)
        cur = { band, x0: bx.x0, y0: bx.y0, x1: bx.x1, y1: bx.y1 }
      }
    }
    if (cur) tokens.push(cur)
  }
  // a dot, a stub or a speck on its own is not a token
  // specks, dirt and line stubs are much smaller than written characters
  return tokens.filter((t) => t.y1 - t.y0 >= Math.max(charH * 0.45, spacing * 0.55))
}

/**
 * A line halfway between two lines (follows both along curves). Where only one of them was
 * found (a line seen on part of the page), it follows that one, offset by their usual gap.
 */
function midBand(a: Band, b: Band): Band {
  const x0 = Math.min(a.x0, b.x0), x1 = Math.max(a.x1, b.x1)
  const ox0 = Math.max(a.x0, b.x0), ox1 = Math.min(a.x1, b.x1)
  const xs = [...new Set([...(a.pts ?? []).map((p) => p[0]), ...(b.pts ?? []).map((p) => p[0]), x0, x1])].filter((x) => x >= x0 && x <= x1).sort((p, q) => p - q)
  const overlap = xs.filter((x) => x >= ox0 && x <= ox1)
  const gap = overlap.length ? median(overlap.map((x) => bandY(b, x) - bandY(a, x))) : b.y - a.y
  const yAt = (x: number) => {
    const inA = x >= a.x0 && x <= a.x1, inB = x >= b.x0 && x <= b.x1
    if (inA && inB) return (bandY(a, x) + bandY(b, x)) / 2
    return inA ? bandY(a, x) + gap / 2 : bandY(b, x) - gap / 2
  }
  const pts = xs.map((x) => [x, yAt(x)] as [number, number])
  const y = (a.y + b.y) / 2
  return { y, top: Math.round(y - 1), bottom: Math.round(y + 1), x0, x1, pts }
}

/**
 * The string lines of a photographed sheet. Staves are grouped (a much larger gap starts a new
 * one) and a missing line (a gap of about two spacings) is filled in. Then the notes decide
 * whether they are written ON the printed lines or BETWEEN them (some players write a 4-string
 * part in the spaces of 6-line paper): in the second case the string lines are the spaces'
 * middles.
 */
export function photoStringLines(bands: Band[], blobs: Box[]): { systems: Band[][]; between: boolean } {
  if (bands.length < 2) return { systems: bands.length ? [bands] : [], between: false }
  const gaps = bands.slice(1).map((b, i) => b.y - bands[i].y).filter((g) => g > 0)
  const spacing = median(gaps) || 20
  const systems = groupSystems(bands, 2.6).map((sys) => {
    // a staff is a run of evenly spaced lines: each gap is the usual one (±20 %) or one line
    // missing (two gaps, ±10 %). Stray lines (scribbles, another page) sit off that rhythm.
    const ok = (gap: number) => Math.abs(gap - spacing) <= spacing * 0.2 || Math.abs(gap - 2 * spacing) <= spacing * 0.2
    let best: [number, number] = [0, 0]
    for (let a = 0; a < sys.length; a++) {
      let b = a
      while (b + 1 < sys.length && ok(sys[b + 1].y - sys[b].y)) b++
      if (b - a > best[1] - best[0]) best = [a, b]
    }
    let run = sys.slice(best[0], best[1] + 1)
    // a missing line is always inside a staff: a double gap at either end is a stray line
    while (run.length > 2 && run[1].y - run[0].y > spacing * 1.5) run = run.slice(1)
    while (run.length > 2 && run[run.length - 1].y - run[run.length - 2].y > spacing * 1.5) run = run.slice(0, -1)
    // fill a missing line inside the staff
    const out: Band[] = [run[0]]
    for (let i = 1; i < run.length; i++) {
      if (run[i].y - run[i - 1].y > spacing * 1.6) out.push(midBand(run[i - 1], run[i]))
      out.push(run[i])
    }
    return out
  }).filter((sys) => sys.length >= 2)
  // where do the digits sit: near a line (on it) or near the middle of a space (between)?
  // Decided per staff (a page can hold an empty staff, or stray lines)
  const decide = (sys: Band[]): boolean | null => {
    const offsets: number[] = []
    for (const bx of blobs) {
      const h = bx.y1 - bx.y0
      if (h < spacing * 0.3 || h > spacing * 1.6) continue
      const cx = (bx.x0 + bx.x1) / 2, cy = (bx.y0 + bx.y1) / 2
      if (cx < sys[0].x0 || cx > sys[0].x1) continue
      const ys = sys.map((b) => bandY(b, cx))
      if (cy < ys[0] - spacing * 0.6 || cy > ys[ys.length - 1] + spacing * 0.6) continue
      offsets.push(Math.min(...ys.map((y) => Math.abs(y - cy))) / spacing)
    }
    return offsets.length >= 4 ? median(offsets) > 0.3 : null
  }
  const votes = systems.map(decide)
  const decided = votes.filter((v): v is boolean => v !== null)
  // staves with too few notes to tell follow the others
  const fallback = decided.length ? decided.filter(Boolean).length * 2 >= decided.length : false
  const between = votes.map((v) => v ?? fallback)
  return {
    systems: systems.map((sys, i) => {
      const lines = between[i] ? sys.slice(1).map((b, k) => midBand(sys[k], b)) : sys.map((b) => ({ ...b }))
      // all string lines of a staff start and end with the staff (names written before it
      // are not notes; a line seen on part of the page still covers the whole staff)
      const x0 = median(sys.map((b) => b.x0)), x1 = median(sys.map((b) => b.x1))
      lines.forEach((b) => { b.x0 = x0; b.x1 = x1 })
      return lines
    }),
    between: between.some(Boolean),
  }
}

/**
 * The left bar of each staff: a vertical stroke spanning (most of) the staff's height near its
 * left end. Notes are written after it; string names ("F C G D") often stand before it.
 * Returns, per staff, the x of the bar (or the staff's start when there is none).
 */
export function staffStarts(b: Bitmap, systems: Band[][]): number[] {
  return systems.map((sys) => {
    const x0 = Math.max(0, Math.round(Math.min(...sys.map((l) => l.x0))))
    const span = Math.round(b.width * 0.25)
    for (let x = x0; x < Math.min(b.width, x0 + span); x++) {
      const top = Math.round(bandY(sys[0], x)), bottom = Math.round(bandY(sys[sys.length - 1], x))
      if (bottom - top < 10) continue
      let ink = 0
      for (let y = top; y <= bottom; y++) if (b.data[y * b.width + x] || (x > 0 && b.data[y * b.width + x - 1]) || (x + 1 < b.width && b.data[y * b.width + x + 1])) ink++
      if (ink >= (bottom - top + 1) * 0.8) return x
    }
    return x0
  })
}

/**
 * The characters of a token: its ink blobs, with blobs stacked over each other (a "5" whose
 * top bar is separate, the dot of a stroke) merged into one character, left to right.
 */
export function tokenChars(blobs: Box[], t: { x0: number; y0: number; x1: number; y1: number }): Box[] {
  const inside = blobs.filter((b) => b.x0 >= t.x0 - 1 && b.x1 <= t.x1 + 1 && b.y0 >= t.y0 - 1 && b.y1 <= t.y1 + 1).sort((a, c) => a.x0 - c.x0)
  const chars: Box[] = []
  for (const b of inside) {
    const prev = chars[chars.length - 1]
    const overlap = prev ? Math.min(prev.x1, b.x1) - Math.max(prev.x0, b.x0) : -1
    if (prev && overlap > Math.min(prev.x1 - prev.x0, b.x1 - b.x0) * 0.5) {
      prev.x0 = Math.min(prev.x0, b.x0); prev.x1 = Math.max(prev.x1, b.x1)
      prev.y0 = Math.min(prev.y0, b.y0); prev.y1 = Math.max(prev.y1, b.y1)
      prev.area += b.area
    } else chars.push({ ...b })
  }
  return chars
}

/**
 * One character as the handwriting model expects it (MNIST's convention, the same as
 * scripts/train-hand-digits.cjs): ink = 1, fitted into a 20×20 box keeping its shape, centred
 * by its centre of ink in 28×28.
 */
export function normalizeGlyph(b: Bitmap, box: { x0: number; y0: number; x1: number; y1: number }): Float32Array {
  const N = 28
  const w = box.x1 - box.x0 + 1, h = box.y1 - box.y0 + 1
  const s = 20 / Math.max(w, h)
  const bw = Math.max(1, Math.round(w * s)), bh = Math.max(1, Math.round(h * s))
  // area sampling (each target pixel averages its source rectangle), then threshold
  const tmp = new Float32Array(bw * bh)
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const sx0 = box.x0 + Math.floor(x / s), sx1 = box.x0 + Math.max(Math.floor(x / s), Math.ceil((x + 1) / s) - 1)
    const sy0 = box.y0 + Math.floor(y / s), sy1 = box.y0 + Math.max(Math.floor(y / s), Math.ceil((y + 1) / s) - 1)
    let ink = 0, n = 0
    for (let yy = sy0; yy <= Math.min(box.y1, sy1); yy++) for (let xx = sx0; xx <= Math.min(box.x1, sx1); xx++) { ink += b.data[yy * b.width + xx]; n++ }
    tmp[y * bw + x] = n && ink / n >= 0.3 ? 1 : 0
  }
  let mx = 0, my = 0, m = 0
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (tmp[y * bw + x]) { mx += x; my += y; m++ }
  const ox = Math.round(14 - (m ? mx / m : bw / 2)), oy = Math.round(14 - (m ? my / m : bh / 2))
  const out = new Float32Array(N * N)
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const X = x + ox, Y = y + oy
    if (X >= 0 && Y >= 0 && X < N && Y < N && tmp[y * bw + x]) out[Y * N + X] = 1
  }
  return out
}

/**
 * Staff paper often has more lines than the instrument has strings (6-line tab paper, a
 * 4-string bass part on its top 4 lines). Drops lines at the bottom of every system that no
 * note ever uses, keeping at least `min` lines.
 */
export function dropUnusedLines(systems: Band[][], used: Set<Band>, min = 4): Band[][] {
  const lastUsed = Math.max(-1, ...systems.flatMap((sys) => sys.map((b, i) => (used.has(b) ? i : -1))))
  const keep = Math.max(min, lastUsed + 1)
  return systems.map((sys) => sys.slice(0, Math.min(sys.length, keep)))
}

// ---------------------------------------------------------------- text side


/** Groups bands into systems: a gap much larger than the usual string spacing starts a new one. */
export function groupSystems(bands: Band[], breakAt = 1.3): Band[][] {
  if (!bands.length) return []
  const gaps = bands.slice(1).map((b, i) => b.y - bands[i].y)
  const g = median(gaps.filter((x) => x > 0)) || 1
  const systems: Band[][] = [[bands[0]]]
  for (let i = 1; i < bands.length; i++) {
    if (gaps[i - 1] > g * breakAt) systems.push([])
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
    .filter((s) => Math.abs((s.y0 + s.y1) / 2 - bandY(band, (s.x0 + s.x1) / 2)) <= half)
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
export function rebuildTabText(bands: Band[], lines: OcrLine[], lineInk?: LineInk, opts: { trimUnusedLines?: boolean } = {}): OcrResult {
  const warnings: string[] = []
  let systems = groupSystems(bands)
  if (!systems.length) {
    return { text: '', systems: 0, notes: 0, warnings: ['No string lines found in the photo. Use a sharp, straight photo of the tab, or type it next to the photo.'] }
  }
  const allSymbols = lines.flatMap((l) => l.symbols)
  const digitW = median(allSymbols.filter((s) => isDigit(s.t)).map((s) => s.x1 - s.x0)) || 10
  const spacing = median(systems.flatMap((sys) => sys.slice(1).map((b, i) => b.y - sys[i].y))) || digitW * 3
  const half = Math.min(spacing * 0.48, digitW * 2.2)

  // lines no digit ever sits on, at the bottom of each system (6-line paper, 4 strings used)
  const usedBands = new Set<Band>()
  for (const sym of allSymbols) if (/\d/.test(sym.t)) {
    const cy = (sym.y0 + sym.y1) / 2, cx = (sym.x0 + sym.x1) / 2
    let best: Band | null = null, bd = Infinity
    for (const b of bands) { const d = Math.abs(bandY(b, cx) - cy); if (d < bd) { bd = d; best = b } }
    if (best && bd <= half) usedBands.add(best)
  }
  if (opts.trimUnusedLines && systems.every((sys) => sys.length >= 5)) systems = dropUnusedLines(systems, usedBands)
  const counts = new Map<number, number>()
  for (const s of systems) counts.set(s.length, (counts.get(s.length) ?? 0) + 1)
  const strings = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
  if (systems.some((s) => s.length !== strings)) warnings.push(`Some systems did not show ${strings} string lines; check them against the photo.`)

  // each symbol belongs to the closest string line only
  const nearestBand = (sym: OcrSymbol) => {
    const cy = (sym.y0 + sym.y1) / 2, cx = (sym.x0 + sym.x1) / 2
    let best = bands[0]
    for (const bd of bands) if (Math.abs(bandY(bd, cx) - cy) < Math.abs(bandY(best, cx) - cy)) best = bd
    return best
  }
  const onAnyBand = (l: OcrLine) => bands.some((b) => Math.abs((l.y0 + l.y1) / 2 - bandY(b, (l.x0 + l.x1) / 2)) <= half)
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
