// Copies the on-device OCR engine (Tesseract.js) into public/ocr so the app works offline.
// Runs before `vite` and `vite build` (npm predev / prebuild). public/ocr is git-ignored.
import { copyFileSync, mkdirSync, existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public', 'ocr')
const files = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  // LSTM-only engine builds; Tesseract.js picks the one the CPU supports
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'core/tesseract-core-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'core/tesseract-core-simd-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'core/tesseract-core-relaxedsimd-lstm.wasm.js'],
  // English, integer "best" model: small (3 MB) and accurate enough for digits and labels
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang/eng.traineddata.gz'],
]
let copied = 0
for (const [from, to] of files) {
  const src = join(root, from)
  const dst = join(out, to)
  mkdirSync(dirname(dst), { recursive: true })
  if (existsSync(dst) && statSync(dst).size === statSync(src).size) continue
  copyFileSync(src, dst)
  copied++
}
console.log(`ocr assets: ${copied} copied, ${files.length - copied} up to date`)
