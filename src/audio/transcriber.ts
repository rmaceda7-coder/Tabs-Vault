import type { RawNote } from './notes'
import type { WorkerRequest, WorkerResponse } from './transcribe.worker'

/** Basic Pitch works on mono audio at this sample rate. */
export const MODEL_SAMPLE_RATE = 22050

/** 1 = only clear notes … 5 = catch everything (more false notes). */
export type Sensitivity = 1 | 2 | 3 | 4 | 5

const SENS: Record<Sensitivity, { onset: number; frame: number; minFrames: number }> = {
  1: { onset: 0.7, frame: 0.45, minFrames: 10 },
  2: { onset: 0.6, frame: 0.38, minFrames: 8 },
  3: { onset: 0.5, frame: 0.3, minFrames: 6 },
  4: { onset: 0.4, frame: 0.25, minFrames: 5 },
  5: { onset: 0.3, frame: 0.2, minFrames: 4 },
}

const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12)

/** Wraps the Basic Pitch web worker. One instance per import screen. */
export class Transcriber {
  private worker = new Worker(new URL('./transcribe.worker.ts', import.meta.url), { type: 'module' })
  private pending: ((m: WorkerResponse) => boolean) | null = null
  private onProgress: ((p: number) => void) | null = null

  constructor() {
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      if (ev.data.type === 'progress') this.onProgress?.(ev.data.value)
      else if (this.pending?.(ev.data)) this.pending = null
    }
  }

  private request<T>(msg: WorkerRequest, accept: (m: WorkerResponse) => T | undefined, transfer: Transferable[] = []): Promise<T> {
    return new Promise((resolve, reject) => {
      this.pending = (m) => {
        if (m.type === 'error') { reject(new Error(m.message)); return true }
        const v = accept(m)
        if (v === undefined) return false
        resolve(v)
        return true
      }
      this.worker.postMessage(msg, transfer)
    })
  }

  /** Runs the model over mono 22.05 kHz audio. */
  analyze(audio: Float32Array, onProgress: (p: number) => void): Promise<{ backend: string; seconds: number }> {
    this.onProgress = onProgress
    const modelUrl = new URL('models/basic-pitch/model.json', document.baseURI).href
    const copy = audio.slice()
    return this.request({ type: 'analyze', audio: copy, modelUrl }, (m) => (m.type === 'analyzed' ? { backend: m.backend, seconds: m.seconds } : undefined), [copy.buffer])
  }

  /** Turns the last analysis into notes; cheap, so it can follow a sensitivity slider. */
  extract(sensitivity: Sensitivity, minPitch: number, maxPitch: number): Promise<RawNote[]> {
    const s = SENS[sensitivity]
    return this.request(
      { type: 'extract', onsetThreshold: s.onset, frameThreshold: s.frame, minNoteFrames: s.minFrames, minHz: midiToHz(minPitch - 0.5), maxHz: midiToHz(maxPitch + 0.5) },
      (m) => (m.type === 'notes' ? m.notes : undefined),
    )
  }

  dispose() {
    this.worker.terminate()
  }
}

/** Decodes any audio file the platform supports into an AudioBuffer. */
export async function decodeAudio(bytes: Uint8Array): Promise<AudioBuffer> {
  const ctx = new AudioContext()
  try {
    return await ctx.decodeAudioData(bytes.slice().buffer)
  } finally {
    void ctx.close()
  }
}

/**
 * Mixes down to mono and resamples to the model's rate. The model is trained on
 * standard pitch (A4 = 440 Hz); for an instrument tuned to another reference the
 * audio is sped up / slowed down by 440/a4 so its notes land on standard pitches.
 * Note times found in the result must be multiplied by `timeScale` to map back.
 */
export async function toModelInput(buffer: AudioBuffer, a4 = 440): Promise<{ pcm: Float32Array; timeScale: number }> {
  const rate = 440 / a4
  const length = Math.max(1, Math.ceil((buffer.duration / rate) * MODEL_SAMPLE_RATE))
  const off = new OfflineAudioContext(1, length, MODEL_SAMPLE_RATE)
  const src = off.createBufferSource()
  src.buffer = buffer
  src.playbackRate.value = rate
  src.connect(off.destination)
  src.start()
  return { pcm: (await off.startRendering()).getChannelData(0), timeScale: rate }
}

/** Maps notes found in pitch-corrected audio back to the original timeline. */
export function rescaleNoteTimes<T extends { start: number; duration: number }>(notes: T[], timeScale: number): T[] {
  return timeScale === 1 ? notes : notes.map((n) => ({ ...n, start: n.start * timeScale, duration: n.duration * timeScale }))
}

/** 16-bit PCM WAV of an AudioBuffer (first channel), e.g. to share a take. */
export function encodeWav(buffer: AudioBuffer): Uint8Array {
  const data = buffer.getChannelData(0)
  const sr = buffer.sampleRate
  const out = new DataView(new ArrayBuffer(44 + data.length * 2))
  const text = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)) }
  text(0, 'RIFF'); out.setUint32(4, 36 + data.length * 2, true); text(8, 'WAVE')
  text(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true)
  out.setUint32(24, sr, true); out.setUint32(28, sr * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true)
  text(36, 'data'); out.setUint32(40, data.length * 2, true)
  for (let i = 0; i < data.length; i++) out.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(data[i] * 32767))), true)
  return new Uint8Array(out.buffer)
}

/** Builds an AudioBuffer from raw mono samples (recordings). */
export function monoBuffer(samples: Float32Array, sampleRate: number): AudioBuffer {
  const b = new AudioBuffer({ numberOfChannels: 1, length: Math.max(1, samples.length), sampleRate })
  b.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
  return b
}
