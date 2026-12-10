/// <reference lib="webworker" />
/**
 * Runs Spotify's Basic Pitch model off the main thread. Keeps the raw model output
 * (frames / onsets / contours) so note extraction can be re-run instantly with
 * different sensitivity settings.
 */
import './workerShim'
import * as tf from '@tensorflow/tfjs'
import { addPitchBendsToNoteEvents, BasicPitch, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch'

export type WorkerRequest =
  | { type: 'analyze'; audio: Float32Array; modelUrl: string }
  | { type: 'extract'; onsetThreshold: number; frameThreshold: number; minNoteFrames: number; minHz: number; maxHz: number }

export type WorkerResponse =
  | { type: 'progress'; value: number }
  | { type: 'analyzed'; backend: string; seconds: number }
  | { type: 'notes'; notes: { pitch: number; start: number; duration: number; amplitude: number }[] }
  | { type: 'error'; message: string }

let model: BasicPitch | null = null
let modelUrlLoaded = ''
let frames: number[][] = []
let onsets: number[][] = []
let contours: number[][] = []

const post = (m: WorkerResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m)

async function ensureBackend() {
  try {
    if (await tf.setBackend('webgl')) return
  } catch { /* fall through */ }
  await tf.setBackend('cpu')
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data
  try {
    if (msg.type === 'analyze') {
      const t0 = performance.now()
      await ensureBackend()
      await tf.ready()
      if (!model || modelUrlLoaded !== msg.modelUrl) {
        model = new BasicPitch(tf.loadGraphModel(msg.modelUrl))
        modelUrlLoaded = msg.modelUrl
      }
      frames = []; onsets = []; contours = []
      await model.evaluateModel(
        msg.audio,
        (f, o, c) => { frames.push(...f); onsets.push(...o); contours.push(...c) },
        (p) => post({ type: 'progress', value: p }),
      )
      post({ type: 'analyzed', backend: tf.getBackend(), seconds: (performance.now() - t0) / 1000 })
    } else if (msg.type === 'extract') {
      if (!frames.length) { post({ type: 'notes', notes: [] }); return }
      // outputToNotesPoly zeroes frames/onsets outside [minHz, maxHz] IN PLACE: pass copies so
      // the cached model output survives a narrow pass (the bass low-range pass) or a new range.
      const copy = (m: number[][]) => m.map((row) => row.slice())
      const events = outputToNotesPoly(copy(frames), copy(onsets), msg.onsetThreshold, msg.frameThreshold, msg.minNoteFrames, true, msg.maxHz, msg.minHz, true)
      const timed = noteFramesToTime(addPitchBendsToNoteEvents(contours, events))
      post({
        type: 'notes',
        notes: timed.map((n) => ({ pitch: n.pitchMidi, start: n.startTimeSeconds, duration: n.durationSeconds, amplitude: n.amplitude })),
      })
    }
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
