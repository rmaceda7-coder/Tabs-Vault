// Trains TabsVault's handwritten-character model for the on-device photo reader:
// digits 0-9 plus "x", "(" and ")" (13 classes, 28x28, ink = 1).
//
// Not part of the app build. Needs @tensorflow/tfjs-node in a separate folder (see
// docs/DEVELOPMENT.md "Handwriting model") and the MNIST files:
//   TFJS_DIR=<folder with node_modules/@tensorflow/tfjs-node> MNIST_DIR=<folder> node scripts/train-hand-digits.cjs
// Labelled samples of the creator's handwriting (from the photos, see docs/DEVELOPMENT.md) are
// added with EXTRA=<file.json>: { train: [{ label: 0..12, pixels: number[784] }], test: [...] }.
// "train" joins the training data (each sample 40× with variations); "test" is only measured.
// Output: public/models/hand-digits/model.json + weights.bin
const fs = require('fs')
const path = require('path')
const util = require('util')
// Node 23+ removed these util helpers that tfjs-node 4.22 still calls
util.isNullOrUndefined = util.isNullOrUndefined || ((v) => v === null || v === undefined)
util.isArray = util.isArray || Array.isArray
const tf = require(path.join(process.env.TFJS_DIR, 'node_modules/@tensorflow/tfjs-node'))

const CLASSES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'x', '(', ')']
const N = 28
const MNIST = process.env.MNIST_DIR
const OUT = path.join(__dirname, '..', 'public', 'models', 'hand-digits')
const EPOCHS = Number(process.env.EPOCHS || 6)

let seed = 12345
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

function readIdx(file, isImages) {
  const b = fs.readFileSync(path.join(MNIST, file))
  const count = b.readUInt32BE(4)
  if (!isImages) return { count, data: b.subarray(8) }
  return { count, data: b.subarray(16) }
}

/** binarize (ink = 1) like the app does */
function binar(src, off) {
  const out = new Float32Array(N * N)
  for (let i = 0; i < N * N; i++) out[i] = src[off + i] > 100 ? 1 : 0
  return out
}

/** fit ink into a 20x20 box (keeping aspect) and centre it by mass in 28x28: MNIST's convention, and the app's */
function normalize(img) {
  let x0 = N, y0 = N, x1 = -1, y1 = -1
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (img[y * N + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (x1 < 0) return img
  const w = x1 - x0 + 1, h = y1 - y0 + 1
  const s = 20 / Math.max(w, h)
  const out = new Float32Array(N * N)
  const bw = Math.max(1, Math.round(w * s)), bh = Math.max(1, Math.round(h * s))
  const tmp = new Float32Array(bw * bh)
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const sx = Math.min(w - 1, Math.floor(x / s)), sy = Math.min(h - 1, Math.floor(y / s))
    tmp[y * bw + x] = img[(y0 + sy) * N + x0 + sx]
  }
  let mx = 0, my = 0, m = 0
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (tmp[y * bw + x]) { mx += x; my += y; m++ }
  const ox = Math.round(14 - (m ? mx / m : bw / 2)), oy = Math.round(14 - (m ? my / m : bh / 2))
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const X = x + ox, Y = y + oy
    if (X >= 0 && Y >= 0 && X < N && Y < N && tmp[y * bw + x]) out[Y * N + X] = 1
  }
  return out
}

/** random small rotation, scale, shear, shift, stroke thickness */
function augment(img) {
  const a = (rand() - 0.5) * 0.4, sc = 0.85 + rand() * 0.3, sh = (rand() - 0.5) * 0.4
  const tx = (rand() - 0.5) * 3, ty = (rand() - 0.5) * 3
  const ca = Math.cos(a), sa = Math.sin(a)
  const out = new Float32Array(N * N)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x - 14 - tx) / sc, v = (y - 14 - ty) / sc
    const sx = Math.round(ca * u + sa * v - sh * v + 14), sy = Math.round(-sa * u + ca * v + 14)
    if (sx >= 0 && sy >= 0 && sx < N && sy < N) out[y * N + x] = img[sy * N + sx]
  }
  const r = rand()
  if (r < 0.25) return morph(out, true)
  if (r < 0.4) return morph(out, false)
  return out
}
function morph(img, dilate) {
  const out = new Float32Array(N * N)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let any = 0, all = 1
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + dx, Y = y + dy
      const v = X >= 0 && Y >= 0 && X < N && Y < N ? img[Y * N + X] : 0
      any = any || v
      all = all && v
    }
    out[y * N + x] = dilate ? any : all
  }
  return out
}

/** pen strokes for the non-digit classes (rasterized thick polylines) */
function strokeImg(polylines, thick) {
  const img = new Float32Array(N * N)
  for (const pl of polylines) for (let i = 1; i < pl.length; i++) {
    const [x0, y0] = pl[i - 1], [x1, y1] = pl[i]
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3) + 1
    for (let k = 0; k <= steps; k++) {
      const x = x0 + ((x1 - x0) * k) / steps, y = y0 + ((y1 - y0) * k) / steps
      for (let dy = -thick; dy <= thick; dy++) for (let dx = -thick; dx <= thick; dx++) {
        if (dx * dx + dy * dy > thick * thick + 0.5) continue
        const X = Math.round(x + dx), Y = Math.round(y + dy)
        if (X >= 0 && Y >= 0 && X < N && Y < N) img[Y * N + X] = 1
      }
    }
  }
  return img
}
function synth(cls) {
  const t = rand() < 0.5 ? 1 : 1.5
  const j = () => (rand() - 0.5) * 3
  if (cls === 10) { // x: two crossing strokes, sometimes curly
    const a = [[6 + j(), 7 + j()], [14 + j(), 14 + j()], [22 + j(), 21 + j()]]
    const b = [[21 + j(), 6 + j()], [14 + j(), 14 + j()], [7 + j(), 22 + j()]]
    return strokeImg([a, b], t)
  }
  // ( or ): an arc, height 18-24, bulge 3-6
  const h = 18 + rand() * 6, bulge = 3 + rand() * 3, top = 14 - h / 2
  const pts = []
  for (let k = 0; k <= 12; k++) {
    const f = k / 12
    const off = Math.sin(f * Math.PI) * bulge
    pts.push([cls === 11 ? 16 - off + j() * 0.2 : 12 + off + j() * 0.2, top + f * h])
  }
  return strokeImg([pts], t)
}

function buildSet(images, labels, count, extra, augmentTimes) {
  const xs = [], ys = []
  for (let i = 0; i < count; i++) {
    const img = normalize(binar(images.data, i * N * N))
    xs.push(img); ys.push(labels.data[i])
  }
  for (let c = 10; c <= 12; c++) for (let i = 0; i < Math.round(count / 10); i++) { xs.push(normalize(synth(c))); ys.push(c) }
  for (const e of extra) for (let k = 0; k < augmentTimes; k++) { xs.push(k ? augment(Float32Array.from(e.pixels)) : Float32Array.from(e.pixels)); ys.push(e.label) }
  return { xs, ys }
}

function toTensors(set, aug) {
  const n = set.xs.length
  const buf = new Float32Array(n * N * N)
  set.xs.forEach((img, i) => buf.set(aug ? augment(img) : img, i * N * N))
  return { x: tf.tensor4d(buf, [n, N, N, 1]), y: tf.oneHot(tf.tensor1d(set.ys, 'int32'), CLASSES.length) }
}

async function main() {
  const trI = readIdx('train-images-idx3-ubyte', true), trL = readIdx('train-labels-idx1-ubyte')
  const teI = readIdx('t10k-images-idx3-ubyte', true), teL = readIdx('t10k-labels-idx1-ubyte')
  const extraFile = process.env.EXTRA ? JSON.parse(fs.readFileSync(process.env.EXTRA, 'utf8')) : { train: [], test: [] }
  const extra = extraFile.train || []
  const own = extraFile.test || []
  const train = buildSet(trI, trL, trI.count, extra, 40)
  const test = buildSet(teI, teL, teI.count, [], 0)
  console.log(`train ${train.xs.length} (the creator's ${extra.length}×40), test ${test.xs.length}, the creator's test ${own.length}`)
  const ownX = own.length ? tf.tensor4d(Float32Array.from(own.flatMap((o) => o.pixels)), [own.length, N, N, 1]) : null
  const ownAcc = async () => {
    if (!ownX) return ''
    const pred = await model.predict(ownX).argMax(-1).data()
    let ok = 0
    own.forEach((o, i) => { if (pred[i] === o.label) ok++ })
    return `, the creator's test ${ok}/${own.length}`
  }

  const model = tf.sequential()
  model.add(tf.layers.conv2d({ inputShape: [N, N, 1], filters: 16, kernelSize: 3, activation: 'relu', padding: 'same' }))
  model.add(tf.layers.maxPooling2d({ poolSize: 2 }))
  model.add(tf.layers.conv2d({ filters: 32, kernelSize: 3, activation: 'relu', padding: 'same' }))
  model.add(tf.layers.maxPooling2d({ poolSize: 2 }))
  model.add(tf.layers.flatten())
  model.add(tf.layers.dropout({ rate: 0.3 }))
  model.add(tf.layers.dense({ units: 24, activation: 'relu' }))
  model.add(tf.layers.dense({ units: CLASSES.length, activation: 'softmax' }))
  model.compile({ optimizer: tf.train.adam(0.002), loss: 'categoricalCrossentropy', metrics: ['accuracy'] })

  const te = toTensors(test, false)
  for (let e = 0; e < EPOCHS; e++) {
    const tr = toTensors(train, true) // fresh augmentation every epoch
    const h = await model.fit(tr.x, tr.y, { epochs: 1, batchSize: 256, shuffle: true, verbose: 0 })
    const [, acc] = model.evaluate(te.x, te.y, { batchSize: 1024 })
    console.log(`epoch ${e + 1}: loss ${h.history.loss[0].toFixed(4)}, test accuracy ${(await acc.data())[0].toFixed(4)}${await ownAcc()}`)
    tr.x.dispose(); tr.y.dispose()
  }
  fs.mkdirSync(OUT, { recursive: true })
  await model.save('file://' + OUT.replace(/\\/g, '/'))
  fs.writeFileSync(path.join(OUT, 'classes.json'), JSON.stringify(CLASSES))
  console.log('saved', OUT)
}
main()
