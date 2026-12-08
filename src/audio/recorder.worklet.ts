/**
 * AudioWorklet that forwards microphone samples (first channel) to the main thread,
 * tagged with the audio-clock frame they started at, so recording and metronome share one clock.
 */

declare const currentFrame: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, ctor: unknown): void

class RecorderProcessor extends AudioWorkletProcessor {
  process(inputs: Float32Array[][]): boolean {
    const ch = inputs[0]?.[0]
    if (ch && ch.length) this.port.postMessage({ frame: currentFrame, samples: ch.slice() })
    return true
  }
}

registerProcessor('tabsvault-recorder', RecorderProcessor)
