import type { Worker } from 'tesseract.js'
import { binarize, despeckle, estimateSkew, findBands, rebuildTabText, removeBands, removeEdgeBorders, type Band, type Bitmap, type OcrLine, type OcrResult } from './layout'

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

function toGray(ctx: CanvasRenderingContext2D, w: number, h: number): Uint8Array {
  const px = ctx.getImageData(0, 0, w, h).data
  const g = new Uint8Array(w * h)
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000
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

export interface OcrDebug {
  scale: number
  skew: number
  bands: number
  ms: number
  rawText: string
  bandList: Band[]
  /** dev: the image the OCR read (data URL) */
  image?: string
}

/** Reads a tab photo on the device. Returns tab text in the parser's dialect. */
export async function readTabOnDevice(file: Blob, onProgress?: (p: OcrProgress) => void, opts: { keepImage?: boolean; psm?: string } = {}): Promise<OcrResult & { debug: OcrDebug }> {
  const t0 = performance.now()
  onProgressRef = onProgress
  const workerP = getWorker(onProgress)
  onProgress?.({ stage: 'preparing' })

  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  // Tesseract reads best with characters ~30 px tall: enlarge small screenshots, shrink huge photos
  const scale = Math.max(0.5, Math.min(4, 3200 / bmp.width))
  const w = Math.round(bmp.width * scale)
  const h = Math.round(bmp.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, 0, 0, w, h)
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
  const bands = findBands(bin)

  const worker = await workerP
  await worker.setParameters({ tessedit_pageseg_mode: (opts.psm ?? '6') as never, preserve_interword_spaces: '1' })
  onProgress?.({ stage: 'reading', progress: 0 })
  const cleaned = bitmapToCanvas(despeckle(removeBands(bin, bands), speck))
  const { data } = await worker.recognize(cleaned, {}, { blocks: true, text: true })
  const lines: OcrLine[] = []
  for (const block of data.blocks ?? []) for (const par of block.paragraphs) for (const line of par.lines) {
    lines.push({
      text: line.text.replace(/\s+$/, ''),
      x0: line.bbox.x0, y0: line.bbox.y0, x1: line.bbox.x1, y1: line.bbox.y1,
      symbols: line.words.flatMap((wd) => wd.symbols.map((s) => ({ t: s.text, x0: s.bbox.x0, y0: s.bbox.y0, x1: s.bbox.x1, y1: s.bbox.y1, conf: s.confidence }))),
    })
  }
  // line ink between two x positions, from the image before the lines were erased
  const lineInk = (band: Band, xa: number, xb: number) => {
    if (xb < xa) return 0
    let cols = 0
    for (let x = Math.max(0, Math.round(xa)); x <= Math.min(bin.width - 1, Math.round(xb)); x++) {
      for (let y = band.top; y <= band.bottom; y++) if (bin.data[y * bin.width + x]) { cols++; break }
    }
    return cols / (Math.round(xb) - Math.round(xa) + 1)
  }
  const result = rebuildTabText(bands, lines, lineInk)
  onProgress?.({ stage: 'done' })
  return { ...result, debug: { scale, skew, bands: bands.length, ms: Math.round(performance.now() - t0), rawText: data.text, bandList: bands, image: opts.keepImage ? cleaned.toDataURL('image/png') : undefined } }
}
