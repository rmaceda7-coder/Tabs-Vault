import workletUrl from './recorder.worklet.ts?worker&url'

/**
 * Records the instrument with an optional metronome and count-in. Mic samples and
 * clicks share the AudioContext clock, so the beat grid of the take is known exactly.
 */

export interface RecordSetup {
  bpm: number
  beatsPerBar: number
  /** bars of clicks before recording counts (0 = start immediately) */
  countInBars: number
  /** keep clicking while recording */
  click: boolean
}

export interface Take {
  samples: Float32Array
  sampleRate: number
  /** seconds into `samples` where bar 1, beat 1 is expected (lead + the latency the browser reports) */
  origin: number
  /** seconds kept before the scheduled bar 1 */
  lead: number
}

export class Recorder {
  readonly ctx: AudioContext
  private stream: MediaStream
  private node: AudioWorkletNode
  private analyser: AnalyserNode
  private gain: GainNode
  private scratch: Float32Array<ArrayBuffer>
  private chunks: { frame: number; samples: Float32Array }[] = []
  private recording = false
  private startFrame = 0
  private barStartTime = 0
  private clickTimer: number | null = null
  private nextClick = 0
  private clickIndex = 0

  private constructor(ctx: AudioContext, stream: MediaStream, node: AudioWorkletNode, analyser: AnalyserNode, gain: GainNode) {
    this.ctx = ctx
    this.stream = stream
    this.node = node
    this.analyser = analyser
    this.gain = gain
    this.scratch = new Float32Array(analyser.fftSize)
    node.port.onmessage = (ev: MessageEvent<{ frame: number; samples: Float32Array }>) => {
      if (this.recording) this.chunks.push(ev.data)
    }
  }

  /**
   * Asks for the microphone / audio interface. Throws if the user denies access.
   * @param deviceId a specific input (from listInputs), or undefined for the default
   * @param gain input boost (1 = unchanged) applied before recording and metering
   */
  static async open(deviceId?: string, gain = 1): Promise<Recorder> {
    const stream = await navigator.mediaDevices.getUserMedia({
      // Raw signal: processing meant for voice calls mangles instruments and removes sustain.
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1,
      },
    })
    const ctx = new AudioContext({ latencyHint: 'interactive' })
    await ctx.audioWorklet.addModule(workletUrl)
    const src = ctx.createMediaStreamSource(stream)
    const gainNode = ctx.createGain()
    gainNode.gain.value = gain
    const node = new AudioWorkletNode(ctx, 'tabsvault-recorder', { numberOfInputs: 1, numberOfOutputs: 0 })
    const analyser = ctx.createAnalyser()
    // Long window so the tuner can read low bass notes (D1 ≈ 37 Hz).
    analyser.fftSize = 4096
    src.connect(gainNode)
    gainNode.connect(node)
    gainNode.connect(analyser)
    return new Recorder(ctx, stream, node, analyser, gainNode)
  }

  /** Available audio inputs. Labels are only filled in after microphone permission was granted. */
  static async listInputs(): Promise<{ id: string; label: string }[]> {
    const all = await navigator.mediaDevices.enumerateDevices()
    return all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Input ${i + 1}` }))
  }

  setGain(gain: number) {
    this.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.02)
  }

  /** Name of the input device in use. */
  inputLabel(): string {
    return this.stream.getAudioTracks()[0]?.label ?? ''
  }

  /** Latest input samples (for the level meter and tuner). */
  samples(): { data: Float32Array; sampleRate: number } {
    this.analyser.getFloatTimeDomainData(this.scratch)
    return { data: this.scratch, sampleRate: this.ctx.sampleRate }
  }

  /** Input level 0..1 for a meter. */
  level(): number {
    const { data } = this.samples()
    let peak = 0
    for (const v of data) peak = Math.max(peak, Math.abs(v))
    return peak
  }

  private clickAt(time: number, accent: boolean) {
    const osc = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    // High-pitched clicks sit above any guitar or bass note, so they are filtered out if they leak into the mic.
    osc.frequency.value = accent ? 3200 : 2600
    gain.gain.setValueAtTime(0.0001, time)
    gain.gain.exponentialRampToValueAtTime(0.5, time + 0.002)
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.04)
    osc.connect(gain).connect(this.ctx.destination)
    osc.start(time)
    osc.stop(time + 0.05)
  }

  /**
   * Starts the count-in and then recording. Resolves when recording actually begins
   * (after the count-in). `onBeat` reports count-in beats for a visual countdown.
   */
  async start(setup: RecordSetup, onBeat?: (beat: number, countingIn: boolean) => void): Promise<void> {
    await this.ctx.resume()
    this.chunks = []
    const beat = 60 / setup.bpm
    const t0 = this.ctx.currentTime + 0.2
    this.barStartTime = t0 + setup.countInBars * setup.beatsPerBar * beat
    this.startFrame = Math.round(this.barStartTime * this.ctx.sampleRate)
    this.nextClick = t0
    this.clickIndex = 0
    const countInBeats = setup.countInBars * setup.beatsPerBar
    // Dev builds only: lets automated tests play a fake instrument in time with bar 1.
    if (import.meta.env.DEV) (window as unknown as { __tvBarStart?: number }).__tvBarStart = performance.now() + (this.barStartTime - this.ctx.currentTime) * 1000

    // Look-ahead scheduler: clicks are placed precisely on the audio clock.
    const schedule = () => {
      while (this.nextClick < this.ctx.currentTime + 0.25) {
        const i = this.clickIndex
        const countingIn = i < countInBeats
        if (countingIn || setup.click) this.clickAt(this.nextClick, i % setup.beatsPerBar === 0)
        const at = this.nextClick
        const delay = Math.max(0, (at - this.ctx.currentTime) * 1000)
        if (countingIn) setTimeout(() => onBeat?.((i % setup.beatsPerBar) + 1, true), delay)
        this.nextClick += beat
        this.clickIndex++
      }
    }
    schedule()
    this.clickTimer = window.setInterval(schedule, 50)
    this.recording = true

    const wait = Math.max(0, (this.barStartTime - this.ctx.currentTime) * 1000)
    await new Promise((r) => setTimeout(r, wait))
    onBeat?.(0, false)
  }

  /** Seconds recorded since bar 1 started. */
  elapsed(): number {
    return Math.max(0, this.ctx.currentTime - this.barStartTime)
  }

  stop(): Take {
    this.recording = false
    if (this.clickTimer !== null) clearInterval(this.clickTimer)
    this.clickTimer = null
    const sr = this.ctx.sampleRate
    // Keep a short lead-in before bar 1 for notes played slightly early.
    const lead = Math.round(0.1 * sr)
    const from = this.startFrame - lead
    const end = this.chunks.reduce((m, c) => Math.max(m, c.frame + c.samples.length), from)
    const out = new Float32Array(Math.max(0, end - from))
    for (const c of this.chunks) {
      const off = c.frame - from
      if (off + c.samples.length <= 0 || off >= out.length) continue
      const s = off < 0 ? c.samples.subarray(-off) : c.samples
      out.set(s.subarray(0, out.length - Math.max(0, off)), Math.max(0, off))
    }
    this.chunks = []
    // The player hears a click output-latency late and the mic delivers input-latency late.
    const outLat = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency || this.ctx.baseLatency || 0
    const inLat = (this.stream.getAudioTracks()[0]?.getSettings() as MediaTrackSettings & { latency?: number }).latency ?? 0.02
    return { samples: out, sampleRate: sr, origin: lead / sr + outLat + inLat, lead: lead / sr }
  }

  async close() {
    if (this.clickTimer !== null) clearInterval(this.clickTimer)
    this.stream.getTracks().forEach((t) => t.stop())
    this.node.disconnect()
    await this.ctx.close()
  }
}
