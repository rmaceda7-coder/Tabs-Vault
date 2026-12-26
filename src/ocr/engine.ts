import type { Worker } from 'tesseract.js'
import { binarize, bandY, components, normalizeGlyph, tokenChars, despeckle, glyphTokens, paperMask, photoStringLines, staffStarts, estimateSkew, findBands, removeLongVerticals, trackLines, type OcrSymbol, rebuildTabText, removeBands, removeEdgeBorders, type Band, type Bitmap, type OcrLine, type OcrResult } from './layout'

/**
 * On-device OCR of a tab photo (free, offline): Tesseract.js running in the web view, with
 * its engine and English model bundled under /ocr (scripts/copy-ocr-assets.mjs).
 */

export interface OcrProgress {
  stage: 'loading' | 'preparing' | 'reading' | 'done'
  /** 0..1 within the stage, when known */
  progress?: number
}

let workerPromise: Promise<Worker> | null = null

async function getWorker(onProgress?: (p: OcrProgress) => void): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker, OEM } = await import('tesseract.js')
      const base = new URL('/ocr/', window.location.href).href
      const w = await createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: base + 'worker.min.js',
        corePath: base + 'core',
        langPath: base + 'lang',
        gzip: true,
        workerBlobURL: false,
        logger: (m: { status: string; progress: number }) => {
          if (m.status === 'recognizing text') onProgressRef?.({ stage: 'reading', progress: m.progress })
        },
      })
      return w
    })()
    workerPromise.catch(() => { workerPromise = null })
  }
  onProgress?.({ stage: 'loading' })
  return workerPromise
}
let onProgressRef: ((p: OcrProgress) => void) | undefined

/** Grey levels of the page; everything outside the paper (a table, a hand) becomes white. */
function toGray(ctx: CanvasRenderingContext2D, w: number, h: number): Uint8Array {
  const px = ctx.getImageData(0, 0, w, h).data
  const mask = paperMask(px, w, h)
  const g = new Uint8Array(w * h)
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = mask[j] ? (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000 : 255
  return g
}

function bitmapToCanvas(b: Bitmap): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = b.width
  c.height = b.height
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(b.width, b.height)
  for (let j = 0, i = 0; j < b.data.length; j++, i += 4) {
    const v = b.data[j] ? 0 : 255
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v
    img.data[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return c
}

let glyphModel: Promise<import('@tensorflow/tfjs').LayersModel> | null = null
let glyphClasses: string[] = []

/** Classifies normalized 28×28 glyphs with the bundled handwriting model (digits, x, parentheses). */
async function classifyGlyphs(glyphs: Float32Array[]): Promise<{ label: string; p: number }[]> {
  const tf = await import('@tensorflow/tfjs')
  if (!glyphModel) {
    const base = new URL('/models/hand-digits/', window.location.href).href
    glyphModel = (async () => {
      glyphClasses = await (await fetch(base + 'classes.json')).json()
      return tf.loadLayersModel(base + 'model.json')
    })()
    glyphModel.catch(() => { glyphModel = null })
  }
  const model = await glyphModel
  const buf = new Float32Array(glyphs.length * 784)
  glyphs.forEach((g, i) => buf.set(g, i * 784))
  const x = tf.tensor4d(buf, [glyphs.length, 28, 28, 1])
  const probs = model.predict(x) as import('@tensorflow/tfjs').Tensor
  const data = await probs.data()
  x.dispose()
  probs.dispose()
  const n = glyphClasses.length
  return glyphs.map((_, i) => {
    let best = 0
    for (let c = 1; c < n; c++) if (data[i * n + c] > data[i * n + best]) best = c
    return { label: glyphClasses[best], p: data[i * n + best] }
  })
}

/** Dev: the cleaned image with the lines (red) and note tokens (green, with what was read). */
function overlay(src: HTMLCanvasElement, bands: Band[], tokens: { x0: number; y0: number; x1: number; y1: number; text: string }[]): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = src.width
  c.height = src.height
  const ctx = c.getContext('2d')!
  ctx.drawImage(src, 0, 0)
  ctx.lineWidth = 2
  bands.forEach((b, i) => {
    ctx.strokeStyle = 'rgba(220,0,0,0.7)'
    ctx.beginPath()
    for (let x = b.x0; x <= b.x1; x += 8) (x === b.x0 ? ctx.moveTo : ctx.lineTo).call(ctx, x, bandY(b, x))
    ctx.stroke()
    ctx.fillStyle = 'red'
    ctx.font = '16px sans-serif'
    ctx.fillText(String(i), Math.max(0, b.x0 - 24), bandY(b, b.x0) + 5)
  })
  ctx.strokeStyle = 'rgba(0,160,0,0.9)'
  ctx.fillStyle = 'rgb(0,130,0)'
  ctx.font = 'bold 18px sans-serif'
  for (const t of tokens) {
    ctx.strokeRect(t.x0, t.y0, t.x1 - t.x0, t.y1 - t.y0)
    ctx.fillText(t.text || '?', t.x0, t.y0 - 3)
  }
  return c
}

export interface OcrDebug {
  scale: number
  skew: number
  bands: number
  ms: number
  rawText: string
  bandList: Band[]
  /** the lines were followed along curves/folds */
  tracked: boolean
  /** handwriting mode: notes read one by one */
  handwriting: boolean
  /** % of note tokens where the page reading and the handwriting model agree (print ≈ high) */
  pageConf?: number
  tokensRead: number
  /** the notes were written between the printed lines */
  between: boolean
  /** dev: the string lines used (staff by staff: centre row, extent) */
  strings?: string[][]
  /** dev: ink blobs not on any string line (opts.keepGlyphs), e.g. a row of sample digits */
  offGlyphs?: { x: number; y: number; h: number; pixels: number[] }[]
  /** dev: characters with their staff and string (opts.keepGlyphs) */
  glyphs?: { system: number; string: number; x: number; pixels: number[]; read: string; p: number }[]
  /** dev: the image the OCR read (data URL) */
  image?: string
}

/** Reads a tab photo on the device. Returns tab text in the parser's dialect. */
export async function readTabOnDevice(file: Blob, onProgress?: (p: OcrProgress) => void, opts: { keepImage?: boolean; psm?: string; rotate?: 0 | 90 | 180 | 270; keepGlyphs?: boolean } = {}): Promise<OcrResult & { debug: OcrDebug }> {
  const t0 = performance.now()
  onProgressRef = onProgress
  const workerP = getWorker(onProgress)
  onProgress?.({ stage: 'preparing' })

  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const rot = opts.rotate ?? 0
  const sideways = rot === 90 || rot === 270
  const srcW = sideways ? bmp.height : bmp.width
  const srcH = sideways ? bmp.width : bmp.height
  // Tesseract reads best with characters ~30 px tall: enlarge small screenshots, shrink huge photos
  const scale = Math.max(0.5, Math.min(4, 3200 / srcW))
  const w = Math.round(srcW * scale)
  const h = Math.round(srcH * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.rotate((rot * Math.PI) / 180)
  const dw = sideways ? h : w, dh = sideways ? w : h
  ctx.drawImage(bmp, -dw / 2, -dh / 2, dw, dh)
  ctx.restore()
  bmp.close()

  // specks grow with the enlargement; removed only from the image the OCR reads (after the
  // lines are erased), because small typed dashes are needed to find the lines
  const speck = Math.round(24 * Math.max(1, scale))
  // a gentler cut for finding the lines: noise goes, small dashes stay
  const lightSpeck = Math.round(24 * Math.sqrt(Math.max(1, scale)))
  let bin = despeckle(binarize(toGray(ctx, w, h), w, h), lightSpeck)
  const skew = estimateSkew(bin)
  if (Math.abs(skew) >= 0.3) {
    // straighten: rotate the original pixels so the string lines run level
    const src = document.createElement('canvas')
    src.width = w
    src.height = h
    src.getContext('2d')!.drawImage(canvas, 0, 0)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    ctx.save()
    ctx.translate(w / 2, h / 2)
    ctx.rotate((-skew * Math.PI) / 180)
    ctx.drawImage(src, -w / 2, -h / 2)
    ctx.restore()
    bin = despeckle(binarize(toGray(ctx, w, h), w, h), lightSpeck)
  }
  bin = removeEdgeBorders(bin)
  // straight lines (typed tabs, flat paper) or tracked lines (curved, folded paper): the
  // tracker is used only when it finds clearly more line length
  const straight = findBands(bin)
  const tracked = trackLines(bin)
  const length = (bs: Band[]) => bs.reduce((n, b) => n + (b.x1 - b.x0), 0)
  const useTracked = length(tracked) > length(straight) * 1.25
  const bands = useTracked ? tracked : straight

  const worker = await workerP
  await worker.setParameters({ tessedit_pageseg_mode: (opts.psm ?? '6') as never, preserve_interword_spaces: '1' })
  onProgress?.({ stage: 'reading', progress: 0 })
  let cleanBits = despeckle(removeBands(bin, bands, useTracked ? 0.75 : 0.35), speck)
  if (useTracked) cleanBits = removeLongVerticals(cleanBits, Math.round(h * 0.3))
  const cleaned = bitmapToCanvas(cleanBits)
  const { data } = await worker.recognize(cleaned, {}, { blocks: true, text: true })
  const pageLines: OcrLine[] = []
  for (const block of data.blocks ?? []) for (const par of block.paragraphs) for (const line of par.lines) {
    pageLines.push({
      text: line.text.replace(/\s+$/, ''),
      x0: line.bbox.x0, y0: line.bbox.y0, x1: line.bbox.x1, y1: line.bbox.y1,
      symbols: line.words.flatMap((wd) => wd.symbols.map((s) => ({ t: s.text, x0: s.bbox.x0, y0: s.bbox.y0, x1: s.bbox.x1, y1: s.bbox.y1, conf: s.confidence }))),
    })
  }
  // line ink between two x positions, from the image before the lines were erased
  const lineInk = (band: Band, xa: number, xb: number) => {
    if (xb < xa) return 0
    let cols = 0
    const up = Math.round(band.y - band.top), dn = Math.round(band.bottom - band.y)
    for (let x = Math.max(0, Math.round(xa)); x <= Math.min(bin.width - 1, Math.round(xb)); x++) {
      const c = Math.round(bandY(band, x))
      for (let y = Math.max(0, c - up); y <= Math.min(bin.height - 1, c + dn); y++) if (bin.data[y * bin.width + x]) { cols++; break }
    }
    return cols / (Math.round(xb) - Math.round(xa) + 1)
  }
  let result = rebuildTabText(bands, pageLines, lineInk)

  // Handwriting: when the page reading found clearly fewer notes than there are characters on
  // the lines, read each note on its own (and find out whether they sit on or between lines)
  let tokensRead = 0
  const offGlyphDump: { x: number; y: number; h: number; pixels: number[] }[] = []
  const glyphDump: { system: number; string: number; x: number; pixels: number[]; read: string; p: number }[] = []
  let debugTokens: { x0: number; y0: number; x1: number; y1: number; text: string }[] = []
  let stringLines = bands
  let stringSystems: Band[][] = []
  let between = false
  let handwriting = false
  let pageConfOut: number | undefined
  if (useTracked && bands.length) {
    const blobs = components(cleanBits, speck)
    const sl = photoStringLines(bands, blobs)
    // notes start after each staff's left bar (names like "F C G D" may stand before it);
    // the bar is looked for in the image before the lines were erased
    const starts = staffStarts(bin, sl.systems)
    sl.systems.forEach((sys, i) => sys.forEach((b) => { b.x0 = Math.max(b.x0, starts[i]) }))
    const tokens = glyphTokens(blobs, sl.systems.flat())
    // classify the tokens' characters with the handwriting model (milliseconds), then decide:
    // on print, Tesseract and the model read the same digits; on handwriting Tesseract guesses
    // (confidently), so the two disagree
    const chars = tokens.map((t) => tokenChars(blobs, t))
    const flat = chars.flat()
    const normalized = flat.map((c) => normalizeGlyph(cleanBits, c))
    const labels = flat.length ? await classifyGlyphs(normalized) : []
    const modelText: string[] = []
    let k0 = 0
    for (const cs of chars) { let txt = ''; for (const _c of cs) { const l = labels[k0++]; if (l.p >= 0.4) txt += l.label } modelText.push(txt) }
    let compared = 0, agree = 0
    tokens.forEach((t, i) => {
      const page = pageLines.flatMap((l) => l.symbols).filter((sym) => /\d/.test(sym.t) && (sym.x0 + sym.x1) / 2 >= t.x0 && (sym.x0 + sym.x1) / 2 <= t.x1 && (sym.y0 + sym.y1) / 2 >= t.y0 - 4 && (sym.y0 + sym.y1) / 2 <= t.y1 + 4)
        .sort((a, b) => a.x0 - b.x0).map((sym) => sym.t).join('')
      const mine = modelText[i].replace(/\D/g, '')
      if (!page && !mine) return
      compared++
      if (page === mine) agree++
    })
    pageConfOut = compared ? Math.round((agree / compared) * 100) : undefined
    if (tokens.length >= 3 && compared >= 3 && agree / compared < 0.5) {
      handwriting = true
      stringLines = sl.systems.flat()
      stringSystems = sl.systems
      between = sl.between
      const gaps = bands.slice(1).map((b, i) => b.y - bands[i].y).filter((g) => g > 0).sort((a, b) => a - b)
      const spacing = gaps[gaps.length >> 1] || 40
      // the page reading is kept only away from the lines (headings, notes)
      const offLine = (y: number, x: number) => bands.every((b) => Math.abs(bandY(b, x) - y) > spacing * 0.5)
      const lines = pageLines.map((l) => ({ ...l, symbols: l.symbols.filter((s) => offLine((s.y0 + s.y1) / 2, (s.x0 + s.x1) / 2)) }))
        .filter((l) => l.symbols.length || offLine((l.y0 + l.y1) / 2, (l.x0 + l.x1) / 2))
      const noteSymbols: OcrSymbol[] = []
      debugTokens = tokens.map((t) => ({ x0: t.x0, y0: t.y0, x1: t.x1, y1: t.y1, text: '' }))
      // each character of each token, already classified above
      if (opts.keepGlyphs) {
        const inToken = new Set(chars.flat().map((c) => `${c.x0},${c.y0}`))
        for (const bx of blobs) {
          const h = bx.y1 - bx.y0
          if (inToken.has(`${bx.x0},${bx.y0}`) || h < 20) continue
          offGlyphDump.push({ x: bx.x0, y: (bx.y0 + bx.y1) / 2, h, pixels: Array.from(normalizeGlyph(cleanBits, bx), (v) => (v ? 1 : 0)) })
        }
        // dev: each character with its staff and string, for labelling the creator's handwriting
        let n = 0
        tokens.forEach((t, i) => chars[i].forEach(() => {
          const si = sl.systems.findIndex((sys) => sys.includes(t.band))
          glyphDump.push({ system: si, string: sl.systems[si]?.indexOf(t.band) ?? -1, x: flat[n].x0, pixels: Array.from(normalized[n], (v) => (v ? 1 : 0)), read: labels[n].label, p: labels[n].p })
          n++
        }))
      }
      let k = 0
      tokens.forEach((t, i) => {
        let text = ''
        let conf = 100
        for (const _c of chars[i]) {
          const { label, p } = labels[k++]
          if (p < 0.4) continue // unreadable: leave it out rather than guess
          text += label
          conf = Math.min(conf, Math.round(p * 100))
        }
        debugTokens[i].text = text
        if (!text) return
        tokensRead++
        // one token is one note ("12", "2(x12)"): its characters are written side by side, so
        // the rebuild reads them as one number however wide the handwritten gaps were
        const cw = (t.x1 - t.x0 + 1) / text.length
        ;[...text].forEach((ch, j) => noteSymbols.push({ t: ch, x0: t.x0 + j * cw, x1: t.x0 + (j + 1) * cw - 1, y0: t.y0, y1: t.y1, conf }))
      })
      if (noteSymbols.length) lines.push({ text: '', x0: 0, y0: 0, x1: 0, y1: 0, symbols: noteSymbols })
      result = rebuildTabText(stringLines, lines, between ? undefined : lineInk, { trimUnusedLines: true })
    }
  }
  onProgress?.({ stage: 'done' })
  return { ...result, debug: { scale, skew, bands: bands.length, ms: Math.round(performance.now() - t0), rawText: data.text, bandList: bands, strings: stringSystems.map((sys) => sys.map((b) => `${Math.round(b.y)} [${Math.round(b.x0)}-${Math.round(b.x1)}]`)), tracked: useTracked, handwriting, pageConf: pageConfOut, tokensRead, between, glyphs: opts.keepGlyphs ? glyphDump : undefined, offGlyphs: opts.keepGlyphs ? offGlyphDump : undefined, image: opts.keepImage ? overlay(cleaned, stringLines, debugTokens).toDataURL('image/png') : undefined } }
}
