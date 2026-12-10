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
const { Beat: BeatClass, Note, Bar: BarClass, Voice, MasterBar, Automation, JsonConverter, Duration, Track, BendPoint, Tuning } = alphaTab.model
const { SlideOutType, VibratoType, AccentuationType, BendType } = alphaTab.model

/** Techniques the editor toggles (Step 5). Slap and pop belong to the beat, the rest to the note. */
export type Technique = 'hammer' | 'slide' | 'bend' | 'vibrato' | 'palmMute' | 'dead' | 'letRing' | 'tie' | 'accent' | 'slap' | 'pop'
export const TECHNIQUES: Technique[] = ['hammer', 'slide', 'bend', 'vibrato', 'palmMute', 'dead', 'letRing', 'tie', 'accent', 'slap', 'pop']

/** A new track: name, GM program (27 clean guitar, 33 finger bass), tuning high string first (MIDI). */
export interface TrackSpec { name: string; program: number; tuning: number[] }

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
    renumberIds(this.score)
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

  // ---------- techniques (Step 5) ----------

  /** Whether the note (or, for slap/pop, the beat) at the cursor has the technique. */
  hasTechnique(t: Technique): boolean {
    const beat = this.beat
    if (t === 'slap') return beat.slap
    if (t === 'pop') return beat.pop
    const n = beat.notes.find((x) => x.string === this.cursor.string)
    if (!n) return false
    switch (t) {
      case 'hammer': return n.isHammerPullOrigin
      case 'slide': return n.slideOutType !== SlideOutType.None
      case 'bend': return !!n.bendPoints?.length
      case 'vibrato': return n.vibrato !== VibratoType.None
      case 'palmMute': return n.isPalmMute
      case 'dead': return n.isDead
      case 'letRing': return n.isLetRing
      case 'tie': return n.isTieDestination
      case 'accent': return n.accentuated !== AccentuationType.None
    }
  }

  /**
   * Turns a technique on or off. Note techniques need a note on the cursor's string; a tie
   * also needs a note on that string in the beat before (it takes that note's fret).
   */
  toggleTechnique(t: Technique) {
    if (this.techniqueBlocker(t)) return
    const on = !this.hasTechnique(t)
    if (t === 'slap' || t === 'pop') {
      if (!this.beat.notes.length) return
      return this.apply(`${t} ${on ? 'on' : 'off'}`, (s, c) => {
        const beat = staffOf(s, c.track).bars[c.bar].voices[0].beats[c.beat]
        beat[t] = on
        if (on) beat[t === 'slap' ? 'pop' : 'slap'] = false
      })
    }
    if (this.fret === null) return
    let tieFret: number | null = null
    if (t === 'tie' && on) {
      tieFret = this.previousNote()?.fret ?? null
      if (tieFret === null) return
    }
    this.apply(`${t} ${on ? 'on' : 'off'}`, (s, c) => {
      const n = staffOf(s, c.track).bars[c.bar].voices[0].beats[c.beat].notes.find((x) => x.string === c.string)!
      switch (t) {
        case 'hammer': n.isHammerPullOrigin = on; break
        case 'slide': n.slideOutType = on ? SlideOutType.Legato : SlideOutType.None; break
        case 'bend':
          // a full-step bend (4 quarter tones), held to the end of the note
          n.bendPoints = null
          n.bendType = BendType.None
          if (on) {
            n.addBendPoint(new BendPoint(0, 0))
            n.addBendPoint(new BendPoint(15, 4))
            n.addBendPoint(new BendPoint(60, 4))
            n.bendType = BendType.Bend
          }
          break
        case 'vibrato': n.vibrato = on ? VibratoType.Slight : VibratoType.None; break
        case 'palmMute': n.isPalmMute = on; break
        case 'dead': n.isDead = on; break
        case 'letRing': n.isLetRing = on; break
        case 'accent': n.accentuated = on ? AccentuationType.Normal : AccentuationType.None; break
        case 'tie':
          n.isTieDestination = on
          if (on && tieFret !== null) n.fret = tieFret
          break
      }
    })
  }

  /**
   * Why a technique cannot be set at the cursor right now, or null when it can.
   * Hammer-on/pull-off and slide join this note to the next note on the same string, which
   * must exist (alphaTab drops them otherwise); a tie needs a note before it on that string.
   */
  techniqueBlocker(t: Technique): string | null {
    if (t === 'slap' || t === 'pop') return this.beat.notes.length ? null : 'needs a note on this beat'
    if (this.fret === null) return 'needs a note on this string'
    if (this.hasTechnique(t)) return null
    if ((t === 'hammer' || t === 'slide') && !this.neighbourNote(1)) return 'type the next note on this string first'
    if (t === 'tie' && !this.neighbourNote(-1)) return 'needs a note before it on this string'
    return null
  }

  /** The note on the cursor's string in the beat before (−1) or after (+1) the cursor. */
  private neighbourNote(dir: -1 | 1): alphaTab.model.Note | null {
    const c = this.cursor
    const bars = staffOf(this.score, c.track).bars
    let bar = c.bar, beat = c.beat + dir
    if (beat < 0) {
      if (bar === 0) return null
      bar--
      beat = bars[bar].voices[0].beats.length - 1
    } else if (beat >= bars[bar].voices[0].beats.length) {
      if (bar === bars.length - 1) return null
      bar++
      beat = 0
    }
    return bars[bar].voices[0].beats[beat].notes.find((n) => n.string === c.string) ?? null
  }

  /** The note on the cursor's string in the beat before the cursor (across a bar line). */
  private previousNote(): alphaTab.model.Note | null {
    const c = this.cursor
    const bars = staffOf(this.score, c.track).bars
    let bar = c.bar, beat = c.beat - 1
    if (beat < 0) {
      if (bar === 0) return null
      bar--
      beat = bars[bar].voices[0].beats.length - 1
    }
    return bars[bar].voices[0].beats[beat].notes.find((n) => n.string === c.string) ?? null
  }

  // ---------- tracks (Step 5) ----------

  get track(): alphaTab.model.Track { return this.score.tracks[this.cursor.track] }
  get capo(): number { return staffOf(this.score, this.cursor.track).capo }
  /** Tuning of the cursor's track, high string first (MIDI). */
  get tuning(): number[] { return [...staffOf(this.score, this.cursor.track).tuning] }

  setTrackName(name: string) {
    const v = name.trim()
    if (!v || v === this.track.name) return
    this.apply('track name', (s, c) => { s.tracks[c.track].name = v; s.tracks[c.track].shortName = v.slice(0, 10) })
  }

  /**
   * New tuning for the cursor's track (high string first). Frets stay; notes on strings the
   * new tuning does not have are removed.
   */
  setTuning(tuning: number[]) {
    if (tuning.length < 1 || tuning.length > 10 || tuning.some((m) => !Number.isInteger(m) || m < 0 || m > 127)) return
    this.apply('tuning', (s, c) => {
      const st = staffOf(s, c.track)
      st.stringTuning = new Tuning('', [...tuning], false)
      for (const bar of st.bars) for (const v of bar.voices) for (const b of v.beats) {
        for (const n of b.notes.filter((x) => x.string > tuning.length)) b.removeNote(n)
      }
    })
  }

  setCapo(fret: number) {
    if (!Number.isInteger(fret) || fret < 0 || fret > 12) return
    this.apply(`capo ${fret}`, (s, c) => { staffOf(s, c.track).capo = fret })
  }

  /** Adds an empty track (every bar a rest) and moves the cursor to it. */
  addTrack(spec: TrackSpec) {
    this.apply('add track', (s) => {
      const t = new Track()
      t.name = spec.name
      t.shortName = spec.name.slice(0, 10)
      t.ensureStaveCount(1)
      const st = t.staves[0]
      st.showTablature = true
      st.showStandardNotation = false
      st.stringTuning = new Tuning('', [...spec.tuning], false)
      for (const mb of s.masterBars) {
        const bar = newBar(mb.timeSignatureNumerator, mb.timeSignatureDenominator)
        bar.staff = st
        st.bars.push(bar)
      }
      assignChannels(s, t, spec.program)
      t.score = s
      s.tracks.push(t)
      return { track: s.tracks.length - 1, bar: 0, beat: 0, string: spec.tuning.length }
    })
  }

  /** Removes the cursor's track (a song keeps at least one). */
  removeTrack() {
    if (this.score.tracks.length <= 1) return
    this.apply('remove track', (s, c) => {
      s.tracks.splice(c.track, 1)
      return { track: Math.min(c.track, s.tracks.length - 1) }
    })
  }

  /**
   * Adds a track of another score (a transcription) to this song: its bars line up with this
   * song's bars from bar 1; the song grows if the track is longer, and a shorter track is
   * padded with rests. This song's time signatures and tempo stay.
   */
  addTrackFrom(other: Score, trackIndex = 0, name?: string) {
    this.apply('add track from', (s) => {
      // a detached copy of the other track (its own score is left untouched)
      const copy = JsonConverter.jsObjectToScore(JsonConverter.scoreToJsObject(other), new alphaTab.Settings())
      const t = copy.tracks[trackIndex]
      if (name?.trim()) { t.name = name.trim(); t.shortName = t.name.slice(0, 10) }
      for (const st of t.staves.slice(1)) st.bars.length = 0
      t.staves.length = 1
      const st = t.staves[0]
      while (s.masterBars.length < st.bars.length) {
        const ref = s.masterBars[s.masterBars.length - 1]
        const mb = new MasterBar()
        mb.timeSignatureNumerator = ref.timeSignatureNumerator
        mb.timeSignatureDenominator = ref.timeSignatureDenominator
        mb.score = s
        s.masterBars.push(mb)
        for (const ot of s.tracks) for (const ost of ot.staves) {
          const bar = newBar(mb.timeSignatureNumerator, mb.timeSignatureDenominator)
          bar.staff = ost
          ost.bars.push(bar)
        }
      }
      st.bars.length = Math.min(st.bars.length, s.masterBars.length)
      while (st.bars.length < s.masterBars.length) {
        const mb = s.masterBars[st.bars.length]
        const bar = newBar(mb.timeSignatureNumerator, mb.timeSignatureDenominator)
        bar.staff = st
        st.bars.push(bar)
      }
      assignChannels(s, t, t.playbackInfo.program)
      t.score = s
      s.tracks.push(t)
      return { track: s.tracks.length - 1, bar: 0, beat: 0, string: st.tuning.length }
    })
  }
}

/**
 * Unique ids for every bar, voice, beat and note of the score. Guitar Pro files link these
 * elements by id: a score loaded from a .gp file numbers them from 0, and objects created
 * since (new beats, a transcription's track) can carry the same numbers, which made the
 * exported file cross-link bars and notes between tracks.
 */
function renumberIds(s: Score) {
  let bar = 0, voice = 0, beat = 0, note = 0
  for (const t of s.tracks) for (const st of t.staves) for (const b of st.bars) {
    b.id = bar++
    for (const v of b.voices) {
      v.id = voice++
      for (const bt of v.beats) {
        bt.id = beat++
        for (const n of bt.notes) n.id = note++
      }
    }
  }
}

/** Gives a track its program and the first two MIDI channels no other track uses (9 is drums). */
function assignChannels(s: Score, t: alphaTab.model.Track, program: number) {
  const used = new Set<number>()
  for (const o of s.tracks) { used.add(o.playbackInfo.primaryChannel); used.add(o.playbackInfo.secondaryChannel) }
  const free = Array.from({ length: 16 }, (_, i) => i).filter((ch) => ch !== 9 && !used.has(ch))
  t.playbackInfo.program = program
  t.playbackInfo.primaryChannel = free[0] ?? 0
  t.playbackInfo.secondaryChannel = free[1] ?? free[0] ?? 1
}
