import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type * as alphaTab from '@coderline/alphatab'
import { useApp } from './store'
import { ask } from '../components/Dialogs'
import { uniqueTitle } from '../core/io/titles'
import { TabViewer } from '../components/TabViewer'
import { InputCheck } from '../components/InputCheck'
import { TuningEditor } from '../components/TuningEditor'
import { deleteCustomTuning, describeTuning, getTunings, isCustomTuning } from '../core/model/tunings'
import { exportGp7, loadScore, summarize } from '../core/io/gp'
import { getSong, saveSong } from '../db/repo'
import { TabEditor } from '../editor/engine'
import { addScoreToLibrary } from '../core/io/library'
import { pickFiles, safeFileName, saveBytes } from '../platform/files'
import { KEYS } from '../audio/toTex'
import { referenceCents } from '../audio/pitch'
import { buildTab, instrumentRange, type BuiltTab } from '../audio/buildTab'
import { estimateGridOffset, estimateTempo, fitPlayedTempo, type RawNote } from '../audio/notes'
import { Recorder } from '../audio/recorder'
import { correctFundamentals } from '../audio/fundamental'
import { detectMonoNotes, dropStringNoise, fillFromModel } from '../audio/monoDetect'
import { findClickSync } from '../audio/clickSync'
import { mapTempo } from '../audio/tempoMap'

/** Last measured speaker → mic round-trip latency (seconds), for takes without an audible click. */
const LATENCY_KEY = 'tv.latency'
import { gateNotes, isSilent, loudnessEnvelope, type Envelope } from '../audio/loudness'
import { decodeAudio, encodeWav, MODEL_SAMPLE_RATE, monoBuffer, rescaleNoteTimes, toModelInput, Transcriber, type Sensitivity } from '../audio/transcriber'

const AUDIO_EXTENSIONS = ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'webm']
const TIME_SIGS = { '4/4': [4, 4], '3/4': [3, 4], '2/4': [2, 4], '6/8': [6, 8], '5/4': [5, 4] } as const
type TimeSig = keyof typeof TIME_SIGS

interface Source {
  buffer: AudioBuffer
  label: string
  /** recordings know their tempo and grid start; uploads are estimated */
  /** in-app recording: metronome tempo, bar 1, and whether the click played during the take */
  recorded: { bpm: number; origin: number; click: boolean } | null
}

/** Bass single notes: how big a jump in loudness (dB) counts as a new note, per Sensitivity. */
// Measured on 4 real D-standard takes (30 ms loudness window): 4–5 dB → every riff note, 2 extras
// in total; 6 → 1 miss; 7 → misses on synthetic takes.
const RISE_DB: Record<Sensitivity, number> = { 1: 6, 2: 5, 3: 4, 4: 3.5, 5: 3 }

/** Adds notes from a second, more sensitive pass unless the same note is already there. */
export function mergeExtra(base: RawNote[], extra: RawNote[], monophonic: boolean): RawNote[] {
  const out = [...base]
  for (const n of extra) {
    // Same note already sounding (a re-detection of the same pluck)…
    const ringing = base.some((b) => b.pitch === n.pitch && n.start > b.start - 0.1 && n.start < b.start + b.duration + 0.03)
    // …or, for single-note parts, another note attacked at the same moment.
    const clash = monophonic && base.some((b) => Math.abs(b.start - n.start) < 0.07)
    // …or, for single-note parts, starting underneath a note that is still sounding (a ghost).
    const underneath = monophonic && base.some((b) => n.start > b.start && n.start < b.start + b.duration - 0.03)
    if (!ringing && !clash && !underneath) out.push(n)
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Settings remembered between sessions (most players always use the same setup). */
interface SavedSetup {
  tuning: string; a4: number; key: string; monophonic: boolean; timeSig: TimeSig; grid: 3 | 4
  recBpm: number; click: boolean; countIn: number; deviceId: string; gain: number
}
const SETUP_KEY = 'tv.audioSetup'
const DEFAULT_SETUP: SavedSetup = {
  tuning: 'Bass 4 Standard (E)', a4: 440, key: 'C', monophonic: true, timeSig: '4/4', grid: 4,
  recBpm: 100, click: true, countIn: 1, deviceId: '', gain: 1,
}
function loadSetup(): SavedSetup {
  try {
    const s = { ...DEFAULT_SETUP, ...JSON.parse(localStorage.getItem(SETUP_KEY) ?? '{}') } as SavedSetup
    if (!(s.tuning in getTunings())) s.tuning = DEFAULT_SETUP.tuning
    return s
  } catch {
    return DEFAULT_SETUP
  }
}

type Phase = { name: 'setup' } | { name: 'countIn'; beat: number } | { name: 'recording' } | { name: 'analyzing'; progress: number } | { name: 'result' }

export function AudioImport() {
  const { go, bands, refresh, songs } = useApp()
  const [title, setTitle] = useState('')
  // the title last taken from a file name: a new file replaces it, a typed title is kept
  const autoTitle = useRef('')
  const [bandId, setBandId] = useState('')
  const [initial] = useState(loadSetup)
  const [tuning, setTuning] = useState(initial.tuning)
  const [a4, setA4] = useState(initial.a4)
  const [keySig, setKeySig] = useState(initial.key)
  const [monophonic, setMonophonic] = useState(initial.monophonic)
  const [timeSig, setTimeSig] = useState<TimeSig>(initial.timeSig)
  const [grid, setGrid] = useState<3 | 4>(initial.grid)
  const [sensitivity, setSensitivity] = useState<Sensitivity>(2)
  const [recBpm, setRecBpm] = useState(initial.recBpm)
  const [click, setClick] = useState(initial.click)
  const [countIn, setCountIn] = useState(initial.countIn)
  const [deviceId, setDeviceId] = useState(initial.deviceId)
  const [gain, setGain] = useState(initial.gain)
  const [inputs, setInputs] = useState<{ id: string; label: string }[]>([])
  const [monitoring, setMonitoring] = useState(false)
  const [editingTuning, setEditingTuning] = useState(false)
  const [tuningsVersion, setTuningsVersion] = useState(0)
  const [analyzedA4, setAnalyzedA4] = useState(440)

  const [phase, setPhase] = useState<Phase>({ name: 'setup' })
  const [source, setSource] = useState<Source | null>(null)
  const [raw, setRaw] = useState<RawNote[] | null>(null)
  const [bpm, setBpm] = useState<number | null>(null)
  /** manual correction of where beat 1 is, in grid slots (e.g. Bluetooth headphone delay) */
  const [gridShift, setGridShift] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [backendInfo, setBackendInfo] = useState('')
  const [playingOriginal, setPlayingOriginal] = useState(false)
  const [tabApi, setTabApi] = useState<alphaTab.AlphaTabApi | null>(null)

  const transcriber = useRef<Transcriber | null>(null)
  const envelope = useRef<Envelope | null>(null)
  /** mono audio at the model's rate, already shifted to A4 = 440 */
  const modelInput = useRef<Float32Array | null>(null)
  const timeScale = useRef(1)
  const monoRef = useRef(initial.monophonic)
  monoRef.current = monophonic
  const recorder = useRef<Recorder | null>(null)
  const playback = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null)
  const meterTimer = useRef<number | null>(null)

  const range = instrumentRange(tuning)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tunings = useMemo(() => getTunings(), [tuningsVersion])

  // Remember the setup for next time.
  useEffect(() => {
    const s: SavedSetup = { tuning, a4, key: keySig, monophonic, timeSig, grid, recBpm, click, countIn, deviceId, gain }
    localStorage.setItem(SETUP_KEY, JSON.stringify(s))
  }, [tuning, a4, keySig, monophonic, timeSig, grid, recBpm, click, countIn, deviceId, gain])

  useEffect(() => { recorder.current?.setGain(gain) }, [gain])

  // Clean up worker, microphone and playback when leaving the screen.
  useEffect(() => () => {
    transcriber.current?.dispose()
    void recorder.current?.close()
    stopOriginal()
    if (meterTimer.current) clearInterval(meterTimer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const extract = useCallback(async (sens: Sensitivity, tuningKey: string) => {
    if (!transcriber.current) return
    const r = instrumentRange(tuningKey)
    let notes = await transcriber.current.extract(sens, r.minPitch, r.maxPitch)
    // Single notes: overtones reported instead of a weak fundamental (laptop / phone mics on
    // bass) are moved down to the played note, measured on the waveform itself.
    if (monoRef.current && modelInput.current) {
      notes = correctFundamentals(notes, { pcm: modelInput.current, sampleRate: MODEL_SAMPLE_RATE }, r).notes
    }
    if (r.bass && monoRef.current && modelInput.current) {
      // Bass lines: the waveform detector (attacks + YIN) is far more reliable than the model
      // on a single low string. Attacks it can't pitch borrow the model's note.
      const detected = detectMonoNotes(modelInput.current, MODEL_SAMPLE_RATE, { ...r, riseDb: RISE_DB[sens], openPitches: r.tuning })
      notes = fillFromModel(dropStringNoise(detected, r.tuning), notes)
    } else if (r.bass) {
      // The model is least confident in its lowest octave, where a bass (especially one tuned
      // down) spends much of its time: read the bottom 7 semitones with more sensitivity.
      const low = await transcriber.current.extract(Math.min(5, sens + 2) as Sensitivity, r.minPitch, r.minPitch + 6)
      notes = mergeExtra(notes, low, monoRef.current)
    }
    // Drop "confident" notes that are really hum, hiss or room noise, then map times
    // back from the pitch-corrected audio to the original recording.
    const gated = envelope.current ? gateNotes(notes, envelope.current) : notes
    setRaw(rescaleNoteTimes(gated, timeScale.current))
  }, [])

  async function analyze(src: Source) {
    setSource(src)
    setError(null)
    setRaw(null)
    setPhase({ name: 'analyzing', progress: 0 })
    try {
      transcriber.current ??= new Transcriber()
      // Instruments tuned to another reference (e.g. A = 432 Hz) are shifted to standard pitch first.
      const { pcm: input, timeScale: scale } = await toModelInput(src.buffer, a4)
      timeScale.current = scale
      setAnalyzedA4(a4)
      modelInput.current = input
      envelope.current = loudnessEnvelope(input, MODEL_SAMPLE_RATE)
      if (isSilent(envelope.current)) {
        setError("We didn't hear your instrument: the recording is almost silent. Check the input device and level, then try again.")
        setPhase({ name: 'setup' })
        return
      }
      const info = await transcriber.current.analyze(input, (p) => setPhase({ name: 'analyzing', progress: p }))
      setBackendInfo(`${src.buffer.duration.toFixed(1)} s of audio analysed in ${info.seconds.toFixed(1)} s (${info.backend})`)
      await extract(sensitivity, tuning)
      setBpm(src.recorded ? src.recorded.bpm : null)
      setPhase({ name: 'result' })
    } catch (e) {
      console.error(e)
      setError(`Analysis failed: ${e instanceof Error ? e.message : String(e)}`)
      setPhase({ name: 'setup' })
    }
  }

  // Re-extract when sensitivity or instrument changes (cheap: model output is cached in the worker).
  useEffect(() => {
    if (phase.name === 'result') void extract(sensitivity, tuning)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensitivity, tuning])

  // Tempo and grid start for the current notes.
  const timing = useMemo(() => {
    if (!raw || !source) return null
    const playable = raw.filter((n) => n.pitch >= range.minPitch && n.pitch <= range.maxPitch && n.amplitude >= 0.15)
    const shift = (t: number) => (gridShift * 60) / t / grid
    const [beatsPerBar] = TIME_SIGS[timeSig]
    // Tempo map: follow the beat from bar 1 (tempo changes become markings in the tab).
    const mapped = (b: number, origin: number, estimated: boolean) => {
      const m = mapTempo(playable, { bpm: b, origin, beatsPerBar })
      return { bpm: m.bpm, origin, estimated, warp: m.warp, tempoChanges: m.changes }
    }
    if (source.recorded) {
      // with the click, its tempo is the target; without it, the tempo comes from the playing
      const t = source.recorded.click ? source.recorded.bpm : (estimateTempo(playable) ?? source.recorded.bpm)
      const played = fitPlayedTempo(playable, t, source.recorded.origin, grid)
      return mapped(played.bpm, played.origin + shift(played.bpm), played.bpm !== source.recorded.bpm)
    }
    // a tempo typed by the user: one fixed tempo
    if (bpm !== null) return { bpm, origin: estimateGridOffset(playable, bpm, grid) + shift(bpm), estimated: false }
    // detected tempo, the fine fit, then the tempo map
    const rough = estimateTempo(playable) ?? 100
    const fitted = fitPlayedTempo(playable, rough, estimateGridOffset(playable, rough, grid), grid)
    return mapped(fitted.bpm, fitted.origin + shift(fitted.bpm), true)
  }, [raw, source, bpm, grid, gridShift, timeSig, range.minPitch, range.maxPitch])

  const built: BuiltTab | null = useMemo(() => {
    if (!raw || !timing) return null
    const [beatsPerBar, beatValue] = TIME_SIGS[timeSig]
    try {
      return buildTab(raw, {
        title: title.trim() || source?.label || 'Audio take', tuning, monophonic,
        bpm: timing.bpm, origin: timing.origin, beatsPerBar, beatValue, slotsPerBeat: grid, minAmplitude: 0.15,
        keySignature: keySig,
        warp: 'warp' in timing ? timing.warp : undefined,
        tempoChanges: 'tempoChanges' in timing ? timing.tempoChanges : undefined,
      })
    } catch (e) {
      console.error(e)
      return null
    }
  }, [raw, timing, timeSig, title, source, tuning, monophonic, grid, keySig])

  const previewGp = useMemo(() => (built ? exportGp7(built.score) : null), [built])

  // Dev builds only: expose intermediate results to automated tests.
  useEffect(() => {
    if (import.meta.env.DEV) Object.assign(window, { __tvAudio: { raw, timing, sampleRate: source?.buffer.sampleRate, duration: source?.buffer.duration } })
  }, [raw, timing, source])

  // ---- input ----
  async function openInput(id = deviceId): Promise<Recorder | null> {
    setError(null)
    if (recorder.current) return recorder.current
    try {
      recorder.current = await Recorder.open(id || undefined, gain)
    } catch (e) {
      console.error(e)
      if (id) {
        // The saved device may be unplugged: fall back to the default input.
        setDeviceId('')
        return openInput('')
      }
      setError('Could not open the microphone. Check that TabsVault is allowed to use it, and that an input device is connected.')
      return null
    }
    // Device names are only available once access was granted.
    setInputs(await Recorder.listInputs())
    return recorder.current
  }

  async function toggleMonitor() {
    if (monitoring) { setMonitoring(false); return }
    if (await openInput()) setMonitoring(true)
  }

  async function changeDevice(id: string) {
    setDeviceId(id)
    const wasOpen = !!recorder.current
    await recorder.current?.close()
    recorder.current = null
    if (wasOpen) await openInput(id)
  }

  // ---- recording ----
  async function startRecording() {
    const rec = await openInput()
    if (!rec) return
    setMonitoring(true)
    meterTimer.current = window.setInterval(() => setElapsed(rec.elapsed()), 100)
    const [beatsPerBar] = TIME_SIGS[timeSig]
    setPhase({ name: 'countIn', beat: 0 })
    await rec.start({ bpm: recBpm, beatsPerBar, countInBars: countIn, click }, (beat, countingIn) => {
      setPhase(countingIn ? { name: 'countIn', beat } : { name: 'recording' })
    })
    setPhase({ name: 'recording' })
  }

  async function stopRecording() {
    const rec = recorder.current
    if (!rec) return
    if (meterTimer.current) clearInterval(meterTimer.current)
    meterTimer.current = null
    const take = rec.stop()
    if (take.samples.length < take.sampleRate * 0.5) {
      setError('The recording is too short.')
      setPhase({ name: 'setup' })
      return
    }
    // Where bar 1 really is: browsers under-report the speaker + mic round trip (a Windows PC
    // reported ~0.05 s and measured 0.31 s, which put every note an eighth off). If the click
    // reached the mic, measure it; otherwise use the last measured latency on this device.
    const [beatsPerBar] = TIME_SIGS[timeSig]
    const sync = findClickSync(take.samples, take.sampleRate, { bpm: recBpm, beatsPerBar, lead: take.lead, countInBars: countIn })
    if (sync) localStorage.setItem(LATENCY_KEY, String(sync.latency))
    const known = Number(localStorage.getItem(LATENCY_KEY))
    const origin = sync ? sync.origin : known > 0 ? take.lead + known : take.origin
    await analyze({ buffer: monoBuffer(take.samples, take.sampleRate), label: 'Recording', recorded: { bpm: recBpm, origin, click } })
  }

  // ---- upload ----
  async function upload() {
    setError(null)
    const files = await pickFiles({ multiple: false, extensions: AUDIO_EXTENSIONS, filterName: 'Audio' })
    if (!files.length) return
    const f = files[0]
    let buffer: AudioBuffer
    try {
      buffer = await decodeAudio(f.bytes)
    } catch {
      setError(`Could not read "${f.name}" as audio. Try WAV, MP3, M4A, OGG or FLAC.`)
      return
    }
    if (buffer.duration > 600) {
      setError('This file is longer than 10 minutes. Please trim it to the part you want to transcribe.')
      return
    }
    // Android's picker can hand back an opaque document id ("39") instead of the file name:
    // leave the title empty then (shown as "Untitled") rather than naming the song "39".
    const base = f.name.replace(/\.[^.]+$/, '')
    const readable = /[A-Za-z]/.test(base)
    if (!title || title === autoTitle.current) {
      autoTitle.current = readable ? base : ''
      setTitle(autoTitle.current)
    }
    await analyze({ buffer, label: readable ? base : 'Audio file', recorded: null })
  }

  // ---- A/B playback ----
  function stopOriginal() {
    if (playback.current) {
      try { playback.current.src.stop() } catch { /* already stopped */ }
      void playback.current.ctx.close()
      playback.current = null
    }
    setPlayingOriginal(false)
  }

  function playOriginal() {
    if (!source) return
    if (playingOriginal) { stopOriginal(); return }
    tabApi?.stop()
    const ctx = new AudioContext()
    const src = ctx.createBufferSource()
    src.buffer = source.buffer
    src.connect(ctx.destination)
    src.onended = () => stopOriginal()
    src.start()
    playback.current = { ctx, src }
    setPlayingOriginal(true)
  }

  function playTab() {
    stopOriginal()
    tabApi?.playPause()
  }

  async function exportTake() {
    if (!source) return
    try {
      await saveBytes(encodeWav(source.buffer), `${safeFileName(title.trim() || source.label)}.wav`, [{ name: 'WAV audio', extensions: ['wav'] }])
    } catch (e) {
      setError(`Could not save the recording: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  async function save() {
    if (!built) return
    // Every recording used to land in the library as "Untitled". Ask for a name, prefilled with
    // a free one; pressing Save on the suggestion (or clearing it) keeps the numbered default,
    // and a name already in the library gets the next number. Cancel does not save.
    const titles = songs.map((x) => x.title)
    const suggested = uniqueTitle(title, titles)
    const entered = await ask.prompt('Name this tab for your library', suggested, 'Save')
    if (entered === null) return
    const name = entered.trim() ? uniqueTitle(entered, titles) : suggested
    built.score.title = name
    setTitle(name)
    const tags = ['from audio', ...(a4 !== 440 ? [`A=${a4}`] : [])]
    const notes = `Transcribed from audio. Tuning: ${tuning} (${describeTuning(tunings[tuning])}), reference A4 = ${a4} Hz.`
    const id = await addScoreToLibrary(built.score, bandId || null, { tags, notes })
    await refresh()
    go({ name: 'song', id })
  }

  /**
   * Adds the transcription as a new track of a song already in the library (its bars line up
   * from bar 1; the song keeps its tempo and time signatures). The song's previous version
   * stays in its history.
   */
  async function addToSong() {
    if (!built) return
    if (songs.length === 0) return void ask.alert('Your library has no songs yet. Use Save to library instead.')
    const id = await ask.choose('Add this transcription as a new track of which song?',
      [...songs].sort((a, b) => a.title.localeCompare(b.title)).map((x) => ({ value: x.id, label: x.title })))
    if (!id) return
    const stored = await getSong(id)
    if (!stored) return
    const name = (await ask.prompt('Name of the new track', title.trim() || 'Transcription', 'Add'))
    if (name === null) return
    const ed = new TabEditor(loadScore(stored.gp))
    ed.addTrackFrom(built.score, 0, name.trim() || 'Transcription')
    const gp = exportGp7(ed.score)
    const sum = summarize(ed.score)
    await saveSong({ ...stored.meta, tracks: sum.tracks, updatedAt: Date.now() }, gp)
    await refresh()
    go({ name: 'song', id })
  }

  async function restart() {
    if (raw && !(await ask.confirm('Discard this transcription and start over?', { okLabel: 'Start over' }))) return
    stopOriginal()
    setSource(null)
    setRaw(null)
    setBpm(null)
    setGridShift(0)
    setPhase({ name: 'setup' })
  }

  const busy = phase.name === 'countIn' || phase.name === 'recording' || phase.name === 'analyzing'

  return (
    <div className="audio-import">
      <header className="song-header">
        <button onClick={() => { stopOriginal(); go({ name: 'library' }) }} disabled={busy}>← Library</button>
        <div className="song-head-title">
          <h1>Audio → tab</h1>
          <span className="muted">Record or upload one instrument playing alone</span>
        </div>
        {phase.name === 'result' && <button onClick={restart}>Start over</button>}
        {phase.name === 'result' && <button disabled={!built || built.notes === 0} onClick={addToSong} title="Add as a new track of a song in your library">Add to a song…</button>}
        {phase.name === 'result' && <button className="primary" disabled={!built || built.notes === 0} onClick={save}>Save to library</button>}
      </header>

      {editingTuning && (
        <TuningEditor base={tuning} onClose={() => setEditingTuning(false)}
          onSaved={(name) => { setEditingTuning(false); setTuningsVersion((v) => v + 1); setTuning(name) }} />
      )}
      <div className="audio-body">
        <section className="audio-settings">
          <label>Title<input value={title} placeholder="Untitled" onChange={(e) => setTitle(e.target.value)} disabled={busy} /></label>
          <label>Band
            <select value={bandId} onChange={(e) => setBandId(e.target.value)} disabled={busy}>
              <option value="">No band</option>
              {bands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <label>Instrument and tuning
            <select value={tuning} disabled={busy}
              onChange={(e) => (e.target.value === '__custom' ? setEditingTuning(true) : setTuning(e.target.value))}>
              {Object.keys(tunings).map((k) => <option key={k} value={k}>{isCustomTuning(k) ? `★ ${k}` : k}</option>)}
              <option value="__custom">+ Custom tuning…</option>
            </select>
            <span className="hint-line">
              {describeTuning(tunings[tuning])} (low → high)
              {isCustomTuning(tuning) && !busy && (
                <button className="link" onClick={async () => {
                  if (!(await ask.confirm(`Delete the custom tuning "${tuning}"?`, { okLabel: 'Delete', danger: true }))) return
                  deleteCustomTuning(tuning); setTuning(DEFAULT_SETUP.tuning); setTuningsVersion((v) => v + 1)
                }}>delete</button>
              )}
            </span>
          </label>
          <label>Reference pitch (A4)
            <span className="row inline">
              <select value={[440, 432, 442, 444].includes(a4) ? String(a4) : 'custom'} disabled={busy}
                onChange={(e) => setA4(e.target.value === 'custom' ? (a4 === 440 ? 435 : a4) : Number(e.target.value))}>
                <option value="440">440 Hz (standard)</option>
                <option value="432">432 Hz</option>
                <option value="442">442 Hz</option>
                <option value="444">444 Hz</option>
                <option value="custom">Other…</option>
              </select>
              {![440, 432, 442, 444].includes(a4) && (
                <input type="number" min={400} max={480} step={0.5} value={a4} disabled={busy} className="narrow"
                  onChange={(e) => setA4(Math.max(400, Math.min(480, Number(e.target.value) || 440)))} />
              )}
            </span>
            <span className="hint-line">{a4 === 440 ? 'Standard concert pitch' : `${referenceCents(a4) > 0 ? '+' : ''}${referenceCents(a4)} cents from standard; corrected before recognition`}</span>
          </label>
          <label>Key
            <select value={keySig} onChange={(e) => setKeySig(e.target.value)} disabled={busy}>
              {KEYS.map(([label, tex]) => <option key={tex} value={tex}>{label}</option>)}
            </select>
          </label>
          <label>What is played
            <select value={monophonic ? 'single' : 'chords'} onChange={(e) => setMonophonic(e.target.value === 'single')} disabled={busy}>
              <option value="single">Single notes (riff, bass line, solo)</option>
              <option value="chords">Chords allowed</option>
            </select>
          </label>
          <div className="row">
            <label>Time signature
              <select value={timeSig} onChange={(e) => setTimeSig(e.target.value as TimeSig)} disabled={busy}>
                {Object.keys(TIME_SIGS).map((k) => <option key={k}>{k}</option>)}
              </select>
            </label>
            <label>Shortest note
              <select value={grid} onChange={(e) => setGrid(Number(e.target.value) as 3 | 4)} disabled={busy}>
                <option value={4}>16th notes</option>
                <option value={3}>8th-note triplets</option>
              </select>
            </label>
          </div>
        </section>

        {error && <div className="error">{error}</div>}

        {(phase.name === 'setup' || phase.name === 'countIn' || phase.name === 'recording') && (
          <section className="audio-sources">
            <div className="source-card">
              <h2>🎙 Record</h2>
              <p className="muted">Plug in or play near the mic. Use headphones so the click is not recorded.</p>
              <div className="row">
                <label>Input
                  <select value={deviceId} onChange={(e) => changeDevice(e.target.value)} disabled={busy}>
                    <option value="">Default input</option>
                    {inputs.filter((d) => d.id && d.id !== 'default').map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                  </select>
                </label>
                <label className="slider" title="Boost a weak input signal">
                  <span className="slider-label">Gain <b>{gain.toFixed(1)}×</b></span>
                  <input type="range" min={0.5} max={8} step={0.5} value={gain} onChange={(e) => setGain(Number(e.target.value))} />
                </label>
              </div>
              {monitoring && recorder.current
                ? <InputCheck recorder={recorder.current} a4={a4} tuning={tunings[tuning].notes} compact={phase.name !== 'setup'} />
                : <button onClick={toggleMonitor} disabled={busy}>🎚 Check input level and tuning</button>}
              {monitoring && phase.name === 'setup' && <button className="ghost" onClick={toggleMonitor}>Hide input check</button>}
              <div className="row">
                <label>Tempo (bpm)<input type="number" min={30} max={300} value={recBpm} onChange={(e) => setRecBpm(Math.max(30, Math.min(300, +e.target.value || 100)))} disabled={busy} /></label>
                <label>Count-in
                  <select value={countIn} onChange={(e) => setCountIn(+e.target.value)} disabled={busy}>
                    <option value={0}>None</option><option value={1}>1 bar</option><option value={2}>2 bars</option>
                  </select>
                </label>
              </div>
              <label className="check"><input type="checkbox" checked={click} onChange={(e) => setClick(e.target.checked)} disabled={busy} /> Metronome click while recording</label>
              {phase.name === 'setup' && <button className="primary big" onClick={startRecording}>● Record</button>}
              {phase.name === 'countIn' && <div className="countin">{phase.beat || '…'}</div>}
              {phase.name === 'recording' && (
                <>
                  <div className="rec-status"><span className="rec-dot" /> Recording {elapsed.toFixed(1)} s</div>
                  <button className="primary big" onClick={stopRecording}>■ Stop and transcribe</button>
                </>
              )}
            </div>
            {phase.name === 'setup' && (
              <div className="source-card">
                <h2>📁 Upload</h2>
                <p className="muted">A recording of the part on its own: WAV, MP3, M4A, OGG or FLAC. Clean or direct-input (DI) recordings work best.</p>
                <button className="big" onClick={upload}>Choose audio file</button>
              </div>
            )}
          </section>
        )}

        {phase.name === 'analyzing' && (
          <section className="analyzing">
            <p>Listening for notes… {Math.round(phase.progress * 100)}%</p>
            <div className="meter"><div style={{ width: `${phase.progress * 100}%` }} /></div>
            <p className="muted">The first run loads the recognition model; later runs are faster.</p>
          </section>
        )}

        {phase.name === 'result' && (
          <>
            <section className="result-bar">
              <button onClick={playOriginal}>{playingOriginal ? '■ Stop original' : '▶ Original audio'}</button>
              <button onClick={playTab} disabled={!tabApi}>▶❚❚ Tab</button>
              <button onClick={exportTake} title="Save the audio as a WAV file">⤓ WAV</button>
              {a4 !== analyzedA4 && source && <button className="primary" onClick={() => analyze(source)}>Re-analyse at A4 = {a4} Hz</button>}
              <label className="slider" title="How many notes to accept">
                <span className="slider-label">Sensitivity <b>{sensitivity}</b></span>
                <input type="range" min={1} max={5} step={1} value={sensitivity} onChange={(e) => setSensitivity(Number(e.target.value) as Sensitivity)} />
              </label>
              {timing && (
                <span className="tempo-edit">
                  Tempo
                  <input type="number" min={30} max={300} value={Math.round(timing.bpm)} disabled={!!source?.recorded}
                    onChange={(e) => setBpm(Math.max(30, Math.min(300, +e.target.value || timing.bpm)))} />
                  {!source?.recorded && (
                    <>
                      <button className="mini" title="Half tempo" onClick={() => setBpm(Math.round(timing.bpm / 2))}>½×</button>
                      <button className="mini" title="Double tempo" onClick={() => setBpm(Math.round(timing.bpm * 2))}>2×</button>
                      {timing.estimated && <span className="muted">(detected)</span>}
                    </>
                  )}
                  {source?.recorded && timing.estimated && <span className="muted">(as played)</span>}
                  {'tempoChanges' in timing && timing.tempoChanges && timing.tempoChanges.length > 0 && (
                    <span className="muted tempo-changes" title="Tempo markings written into the tab">
                      then {timing.tempoChanges.map((c) => `bar ${c.bar + 1}: ${c.bpm}`).join(' · ')}
                    </span>
                  )}
                </span>
              )}
              <span className="tempo-edit" title="If every note looks one step early or late (for example with Bluetooth headphones), move the beat grid">
                Beat grid
                <button className="mini" onClick={() => setGridShift(gridShift + 1)}>◀</button>
                <button className="mini" onClick={() => setGridShift(gridShift - 1)}>▶</button>
                {gridShift !== 0 && <span className="muted">{gridShift > 0 ? `${gridShift} earlier` : `${-gridShift} later`}</span>}
              </span>
              <span className="muted">
                {built ? `${built.notes} notes · ${built.bars} bars` : 'No notes'}
                {built?.dropped ? ` · ${built.dropped} out of range` : ''}
              </span>
            </section>
            {built && built.notes === 0 && (
              <div className="error">No notes found. Try a higher sensitivity, check the instrument setting, or record closer to the mic.</div>
            )}
            {previewGp && <TabViewer key={previewGp.length + ':' + (built?.tex.length ?? 0)} data={previewGp} onApi={setTabApi} />}
            <p className="muted small">{backendInfo}. Check the result: fast passages, bends and heavy distortion may need fixing in the editor (coming in the next steps).</p>
          </>
        )}
      </div>
    </div>
  )
}
