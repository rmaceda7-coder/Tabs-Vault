import * as alphaTab from '@coderline/alphatab'

/**
 * Tab editor engine (ROADMAP Step 4).
 *
 * Edits work directly on alphaTab's Score, so everything a Guitar Pro file carries (techniques,
 * lyrics, automations…) survives editing. Every command:
 *   1. snapshots the score (alphaTab's JSON form) for undo,
 *   2. mutates the model (arrays spliced directly where needed),
 *   3. rebuilds the score from its JSON form, which recomputes every index and link alphaTab
 *      keeps (bar/beat indexes, next/previous, tuplet groups, durations).
 * The cursor addresses track → bar → beat → string; alphaTab numbers strings from 1 = lowest.
 */

type Score = alphaTab.model.Score
type Beat = alphaTab.model.Beat
type Bar = alphaTab.model.Bar
const { Beat: BeatClass, Note, Bar: BarClass, Voice, MasterBar, Automation, JsonConverter, Duration } = alphaTab.model

export interface Cursor {
  track: number
  bar: number
  beat: number
  /** alphaTab string number: 1 = lowest string */
  string: number
}

/** A copied bar: enough to paste notes and rhythm (techniques come with Step 5). */
export interface BarClip {
  beats: { duration: number; dots: number; tuplet: [number, number] | null; notes: { string: number; fret: number }[] }[]
}

export type BarStatus = 'ok' | 'under' | 'over'

/** Note values from longest to shortest, as the duration keys step through them. */
export const DURATIONS = [Duration.Whole, Duration.Half, Duration.Quarter, Duration.Eighth, Duration.Sixteenth, Duration.ThirtySecond, Duration.SixtyFourth]
export const MAX_FRET = 24
const WHOLE_TICKS = 3840

/** Length of a beat in ticks (quarter = 960), with dots and tuplets. */
export function beatTicks(b: Pick<Beat, 'duration' | 'dots' | 'tupletNumerator' | 'tupletDenominator'>): number {
  let t = WHOLE_TICKS / b.duration
  if (b.dots === 1) t *= 1.5
  else if (b.dots === 2) t *= 1.75
  if (b.tupletNumerator > 0 && b.tupletDenominator > 0) t = (t * b.tupletDenominator) / b.tupletNumerator
  return Math.round(t)
}

/** Whether a bar's beats add up to its time signature. */
export function barStatus(score: Score, track: number, bar: number): BarStatus {
  const mb = score.masterBars[bar]
  const expected = mb.timeSignatureNumerator * (WHOLE_TICKS / mb.timeSignatureDenominator)
  const got = staffOf(score, track).bars[bar].voices[0].beats.reduce((s, b) => s + beatTicks(b), 0)
  return got === expected ? 'ok' : got < expected ? 'under' : 'over'
}

/** Every bar that does not add up, for the given track. */
export function invalidBars(score: Score, track: number): { bar: number; status: BarStatus }[] {
  return score.masterBars.map((_, i) => ({ bar: i, status: barStatus(score, track, i) })).filter((x) => x.status !== 'ok')
}

function staffOf(score: Score, track: number) {
  return score.tracks[track].staves[0]
}

/** Rests that fill one bar of the given time signature (one beat per denominator unit). */
function restBeats(num: number, den: number): Beat[] {
  return Array.from({ length: num }, () => {
    const b = new BeatClass()
    b.duration = den as alphaTab.model.Duration
    return b
  })
}

function newBar(num: number, den: number): Bar {
  const bar = new BarClass()
  const v = new Voice()
  for (const b of restBeats(num, den)) v.addBeat(b)
  bar.addVoice(v)
  return bar
}

/**
 * The voice at the cursor, ready to edit. A bar that is a single rest (how new songs and
 * GP files store an empty bar) is first split into one rest per beat, so typing a fret
 * gives a quarter note in 4/4, not a whole note.
 */
function editableVoice(s: Score, c: Cursor) {
  const voice = staffOf(s, c.track).bars[c.bar].voices[0]
  const mb = s.masterBars[c.bar]
  if (voice.beats.length === 1 && voice.beats[0].notes.length === 0 && mb.timeSignatureNumerator > 1) {
    voice.beats.splice(0, 1)
    for (const b of restBeats(mb.timeSignatureNumerator, mb.timeSignatureDenominator)) { b.voice = voice; voice.beats.push(b) }
  }
  return voice
}

export class TabEditor {
  score: Score
  cursor: Cursor
  clipboard: BarClip | null = null
  private undoStack: { snap: unknown; cursor: Cursor; label: string }[] = []
  private redoStack: { snap: unknown; cursor: Cursor; label: string }[] = []
  private listeners = new Set<() => void>()
  /** Bumped on every change; the UI re-renders and autosaves when it moves. */
  version = 0

  constructor(score: Score, cursor: Partial<Cursor> = {}) {
    this.score = score
    this.cursor = this.clamp({ track: 0, bar: 0, beat: 0, string: this.stringCount(cursor.track ?? 0), ...cursor })
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  get canUndo() { return this.undoStack.length > 0 }
  get canRedo() { return this.redoStack.length > 0 }
  get undoLabel() { return this.undoStack[this.undoStack.length - 1]?.label ?? null }

  // ---------- reading ----------

  stringCount(track = this.cursor?.track ?? 0): number {
    return staffOf(this.score, track).tuning.length
  }
  get bar(): Bar { return staffOf(this.score, this.cursor.track).bars[this.cursor.bar] }
  get beat(): Beat { return this.bar.voices[0].beats[this.cursor.beat] }
  /** The fret at the cursor, or null when that string is silent there. */
  get fret(): number | null {
    return this.beat.notes.find((n) => n.string === this.cursor.string)?.fret ?? null
  }
  barStatus(bar = this.cursor.bar): BarStatus { return barStatus(this.score, this.cursor.track, bar) }

  // ---------- cursor (no undo) ----------

  private clamp(c: Cursor): Cursor {
    const track = Math.max(0, Math.min(this.score.tracks.length - 1, c.track))
    const bars = staffOf(this.score, track).bars
    const bar = Math.max(0, Math.min(bars.length - 1, c.bar))
    const beat = Math.max(0, Math.min(bars[bar].voices[0].beats.length - 1, c.beat))
    const string = Math.max(1, Math.min(this.stringCount(track), c.string))
    return { track, bar, beat, string }
  }

  moveTo(c: Partial<Cursor>) {
    this.cursor = this.clamp({ ...this.cursor, ...c })
    this.emit(false)
  }

  /** Up = towards the higher string (drawn above). */
  moveString(delta: number) { this.moveTo({ string: this.cursor.string + delta }) }

  moveLeft() {
    const c = this.cursor
    if (c.beat > 0) return this.moveTo({ beat: c.beat - 1 })
    if (c.bar > 0) {
      const prev = staffOf(this.score, c.track).bars[c.bar - 1].voices[0].beats.length
      this.moveTo({ bar: c.bar - 1, beat: prev - 1 })
    }
  }

  /**
   * Next beat. At the end of a bar that is not full yet, a new beat (a rest of the same
   * length) is added, so a riff can be typed straight through; at the end of the last bar,
   * a new bar is added. Those additions are undoable edits.
   */
  moveRight() {
    const c = this.cursor
    const beats = this.bar.voices[0].beats
    if (c.beat < beats.length - 1) return this.moveTo({ beat: c.beat + 1 })
    if (this.barStatus() === 'under') return this.insertBeat(true)
    if (c.bar < this.score.masterBars.length - 1) return this.moveTo({ bar: c.bar + 1, beat: 0 })
    this.insertBar(true)
  }

  moveBar(delta: number) { this.moveTo({ bar: this.cursor.bar + delta, beat: 0 }) }

  // ---------- edits (undoable) ----------

  /** `amend`: fold this edit into the previous undo step (the 2nd digit of a two-digit fret). */
  private apply(label: string, mutate: (score: Score, c: Cursor) => Partial<Cursor> | void, amend = false) {
    const last = amend ? this.undoStack.pop() : undefined
    const snap = last?.snap ?? JsonConverter.scoreToJsObject(this.score)
    const before = last?.cursor ?? { ...this.cursor }
    const next = mutate(this.score, { ...this.cursor }) ?? {}
    this.score = JsonConverter.jsObjectToScore(JsonConverter.scoreToJsObject(this.score), new alphaTab.Settings())
    this.undoStack.push({ snap, cursor: before, label })
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
    this.cursor = this.clamp({ ...this.cursor, ...next })
    this.emit(true)
  }

  undo() { this.swap(this.undoStack, this.redoStack) }
  redo() { this.swap(this.redoStack, this.undoStack) }

  private swap(from: typeof this.undoStack, to: typeof this.undoStack) {
    const step = from.pop()
    if (!step) return
    to.push({ snap: JsonConverter.scoreToJsObject(this.score), cursor: { ...this.cursor }, label: step.label })
    this.score = JsonConverter.jsObjectToScore(step.snap, new alphaTab.Settings())
    this.cursor = this.clamp(step.cursor)
    this.emit(true)
  }

  private emit(changed: boolean) {
    if (changed) this.version++
    for (const fn of this.listeners) fn()
  }

  /**
   * Puts a fret on the cursor's string (replacing what was there); turns a rest into a note.
   * `amend` makes it one undo step with the previous edit (typing 1 then 2 gives 12).
   */
  setFret(fret: number, opts: { amend?: boolean } = {}) {
    if (!Number.isInteger(fret) || fret < 0 || fret > MAX_FRET) return
    this.apply(`fret ${fret}`, (s, c) => {
      const beat = editableVoice(s, c).beats[c.beat]
      for (const n of beat.notes.filter((x) => x.string === c.string)) beat.removeNote(n)
      beat.isEmpty = false
      const note = new Note()
      note.string = c.string
      note.fret = fret
      beat.addNote(note)
    }, opts.amend)
  }

  /** Removes the note on the cursor's string (the beat becomes a rest when nothing is left). */
  clearNote() {
    if (this.fret === null) return
    this.apply('clear note', (s, c) => {
      const beat = staffOf(s, c.track).bars[c.bar].voices[0].beats[c.beat]
      for (const n of beat.notes.filter((x) => x.string === c.string)) beat.removeNote(n)
    })
  }

  /** Turns the beat into a rest (all its notes removed). */
  makeRest() {
    this.apply('rest', (s, c) => {
      const beat = staffOf(s, c.track).bars[c.bar].voices[0].beats[c.beat]
      for (const n of [...beat.notes]) beat.removeNote(n)
    })
  }

  setDuration(d: alphaTab.model.Duration) {
    if (!DURATIONS.includes(d)) return
    this.apply(`duration 1/${d}`, (s, c) => { editableVoice(s, c).beats[c.beat].duration = d })
  }

  /** One step longer (+1) or shorter (−1) in the list whole … 64th. */
  stepDuration(delta: 1 | -1) {
    const i = DURATIONS.indexOf(this.beat.duration)
    const j = i < 0 ? 2 : Math.max(0, Math.min(DURATIONS.length - 1, i - delta))
    this.setDuration(DURATIONS[j])
  }

  toggleDot() {
    this.apply('dot', (s, c) => {
      const beat = editableVoice(s, c).beats[c.beat]
      beat.dots = beat.dots ? 0 : 1
    })
  }

  /** Triplet on/off (3 in the time of 2). */
  toggleTriplet() {
    this.apply('triplet', (s, c) => {
      const beat = editableVoice(s, c).beats[c.beat]
      const on = beat.tupletNumerator === 3 && beat.tupletDenominator === 2
      beat.tupletNumerator = on ? -1 : 3
      beat.tupletDenominator = on ? -1 : 2
    })
  }

  /** New rest beat (same length as the current one) after or before the cursor; the cursor moves to it. */
  insertBeat(after = true) {
    this.apply('insert beat', (s, c) => {
      const voice = editableVoice(s, c)
      const cur = voice.beats[c.beat]
      const b = new BeatClass()
      b.duration = cur.duration
      b.dots = cur.dots
      b.voice = voice
      const at = after ? c.beat + 1 : c.beat
      voice.beats.splice(at, 0, b)
      return { beat: at }
    })
  }

  /** Removes the beat at the cursor; an emptied bar gets a whole-bar rest back. */
  deleteBeat() {
    this.apply('delete beat', (s, c) => {
      const voice = editableVoice(s, c)
      voice.beats.splice(c.beat, 1)
      if (voice.beats.length === 0) {
        const mb = s.masterBars[c.bar]
        for (const b of restBeats(mb.timeSignatureNumerator, mb.timeSignatureDenominator)) { b.voice = voice; voice.beats.push(b) }
      }
      return { beat: Math.min(c.beat, voice.beats.length - 1) }
    })
  }

  /** New empty bar (same time signature) after or before the cursor's bar, in every track. */
  insertBar(after = true) {
    this.apply('insert bar', (s, c) => {
      const at = after ? c.bar + 1 : c.bar
      const ref = s.masterBars[c.bar]
      const mb = new MasterBar()
      mb.timeSignatureNumerator = ref.timeSignatureNumerator
      mb.timeSignatureDenominator = ref.timeSignatureDenominator
      mb.score = s
      s.masterBars.splice(at, 0, mb)
      for (const t of s.tracks) for (const st of t.staves) {
        const bar = newBar(mb.timeSignatureNumerator, mb.timeSignatureDenominator)
        bar.staff = st
        st.bars.splice(at, 0, bar)
      }
      return { bar: at, beat: 0 }
    })
  }

  /** Removes the cursor's bar from every track (a song keeps at least one bar). */
  deleteBar() {
    if (this.score.masterBars.length <= 1) return
    this.apply('delete bar', (s, c) => {
      s.masterBars.splice(c.bar, 1)
      for (const t of s.tracks) for (const st of t.staves) st.bars.splice(c.bar, 1)
      // tempo of a removed first bar moves to the new first bar
      return { bar: Math.min(c.bar, s.masterBars.length - 1), beat: 0 }
    })
  }

  copyBar() {
    this.clipboard = {
      beats: this.bar.voices[0].beats.map((b) => ({
        duration: b.duration,
        dots: b.dots,
        tuplet: b.tupletNumerator > 0 && b.tupletDenominator > 0 ? [b.tupletNumerator, b.tupletDenominator] : null,
        notes: b.notes.map((n) => ({ string: n.string, fret: n.fret })),
      })),
    }
    this.emit(false)
  }

  /** Replaces the cursor's bar with the copied one (strings beyond this track's are dropped). */
  pasteBar() {
    const clip = this.clipboard
    if (!clip) return
    const strings = this.stringCount()
    this.apply('paste bar', (s, c) => {
      const voice = staffOf(s, c.track).bars[c.bar].voices[0]
      voice.beats.splice(0, voice.beats.length)
      for (const cb of clip.beats) {
        const b = new BeatClass()
        b.duration = cb.duration as alphaTab.model.Duration
        b.dots = cb.dots
        if (cb.tuplet) { b.tupletNumerator = cb.tuplet[0]; b.tupletDenominator = cb.tuplet[1] }
        b.voice = voice
        for (const cn of cb.notes.filter((n) => n.string <= strings)) {
          const n = new Note()
          n.string = cn.string
          n.fret = cn.fret
          b.addNote(n)
        }
        voice.beats.push(b)
      }
      return { beat: 0 }
    })
  }

  /** Time signature of the cursor's bar (and the bars after it that shared the old one). */
  setTimeSignature(num: number, den: number) {
    if (!(num >= 1 && num <= 32) || ![1, 2, 4, 8, 16, 32].includes(den)) return
    this.apply(`time ${num}/${den}`, (s, c) => {
      const old = s.masterBars[c.bar]
      const was = [old.timeSignatureNumerator, old.timeSignatureDenominator]
      for (let i = c.bar; i < s.masterBars.length; i++) {
        const mb = s.masterBars[i]
        if (i > c.bar && (mb.timeSignatureNumerator !== was[0] || mb.timeSignatureDenominator !== was[1])) break
        mb.timeSignatureNumerator = num
        mb.timeSignatureDenominator = den
      }
    })
  }

  /** Tempo marking at the start of the cursor's bar (bar 1's marking is the song's tempo). */
  setTempo(bpm: number) {
    if (!(bpm >= 20 && bpm <= 400)) return
    this.apply(`tempo ${bpm}`, (s, c) => {
      const mb = s.masterBars[c.bar]
      mb.tempoAutomations = [Automation.buildTempoAutomation(false, 0, bpm, 2)]
    })
  }
}
