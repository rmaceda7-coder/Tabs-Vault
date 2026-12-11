import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import * as alphaTab from '@coderline/alphatab'
import { ask } from '../components/Dialogs'
import { loadScore } from '../core/io/gp'
import { DURATIONS, TECHNIQUES, TabEditor, invalidBars, type Cursor, type Technique } from './engine'
import { TrackDialog } from './TrackDialog'

const D = alphaTab.model.Duration
const DURATION_NAMES: Record<number, string> = { 1: 'whole', 2: 'half', 4: 'quarter', 8: '8th', 16: '16th', 32: '32nd', 64: '64th' }
const DURATION_SYMBOLS: Record<number, string> = { 1: '𝅝', 2: '𝅗𝅥', 4: '♩', 8: '♪', 16: '𝅘𝅥𝅯', 32: '𝅘𝅥𝅰', 64: '𝅘𝅥𝅱' }
/** Two digits typed within this time on the same cell make one fret (1, 2 → 12). */
const TWO_DIGIT_MS = 700
/** Autosave this long after the last edit. */
const AUTOSAVE_MS = 1200

/** Toolbar label, keyboard key and name of every technique. */
const TECH: Record<Technique, { label: string; key: string; name: string }> = {
  hammer: { label: 'h/p', key: 'H', name: 'Hammer-on / pull-off to the next note' },
  slide: { label: 'sl', key: 'S', name: 'Slide to the next note' },
  bend: { label: 'bend', key: 'B', name: 'Bend (full step)' },
  vibrato: { label: '~', key: 'V', name: 'Vibrato' },
  palmMute: { label: 'P.M.', key: 'P', name: 'Palm mute' },
  dead: { label: '✕', key: 'X', name: 'Dead (muted) note' },
  letRing: { label: 'ring', key: 'L', name: 'Let ring' },
  tie: { label: 'tie', key: 'Shift+T', name: 'Tie to the previous note on this string' },
  accent: { label: '>', key: 'A', name: 'Accent' },
  slap: { label: 'slap', key: 'Shift+S', name: 'Slap (bass)' },
  pop: { label: 'pop', key: 'Shift+P', name: 'Pop (bass)' },
}
/** Keys that toggle techniques (case matters: s = slide, S = slap). */
const TECH_KEYS: Record<string, Technique> = { h: 'hammer', s: 'slide', b: 'bend', v: 'vibrato', p: 'palmMute', x: 'dead', l: 'letRing', T: 'tie', a: 'accent', S: 'slap', P: 'pop' }
/** Touch screens get the fret pad by default. */
const COARSE = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches

export interface EditorSessionProps {
  api: alphaTab.AlphaTabApi
  /** The song as stored when editing started. */
  gp: Uint8Array
  track: number
  /** Writes the edited score; `first` is true for the first save of this session (keeps a history version). */
  save: (score: alphaTab.model.Score, first: boolean) => Promise<void>
  /** Hands the cursor overlay to the tab viewer. */
  setOverlay: (node: ReactNode) => void
  onExit: () => void
  /** The editor moved to another track (added, removed, or clicked): the song view follows. */
  onTrack?: (track: number) => void
}

interface Box { x: number; y: number; w: number; h: number }

/**
 * Edit mode of the song view: owns a TabEditor over a fresh copy of the song, re-renders the
 * tab after every edit, draws the cursor and the bars that do not add up, takes keyboard and
 * click input, and autosaves.
 */
export function EditorSession({ api, gp, track, save, setOverlay, onExit, onTrack }: EditorSessionProps) {
  const editorRef = useRef<TabEditor | null>(null)
  if (!editorRef.current) editorRef.current = new TabEditor(loadScore(gp), { track })
  const editor = editorRef.current
  const [, setTick] = useState(0)
  const [saveState, setSaveState] = useState<'saved' | 'pending' | 'saving'>('saved')
  const renderedVersion = useRef(-1)
  const firstSave = useRef(true)
  const saveTimer = useRef<number | undefined>(undefined)
  const savedVersion = useRef(0)
  const digit = useRef<{ at: number; key: string; value: number } | null>(null)
  // callbacks from the song view change on every render: keep the latest without re-running effects
  const saveRef = useRef(save)
  saveRef.current = save
  const overlayRef = useRef(setOverlay)
  overlayRef.current = setOverlay
  const exitRef = useRef(onExit)
  exitRef.current = onExit
  const trackRef = useRef(onTrack)
  trackRef.current = onTrack
  const [pad, setPad] = useState(COARSE)
  /** Select mode (phones): taps on the tab extend the selection instead of moving the cursor. */
  const [selectMode, setSelectMode] = useState(false)
  const selectModeRef = useRef(selectMode)
  selectModeRef.current = selectMode
  const [trackDialog, setTrackDialog] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const hintTimer = useRef<number | undefined>(undefined)
  /** Play the note at the cursor once the edit has rendered (hear it while entering). */
  const audition = useRef(false)
  /** Where the last tap/click on the tab was (tab-host coordinates), to pick a string line. */
  const lastPointer = useRef<{ y: number; at: number } | null>(null)

  const say = useCallback((text: string) => {
    setHint(text)
    window.clearTimeout(hintTimer.current)
    hintTimer.current = window.setTimeout(() => setHint(null), 3000)
  }, [])

  /** Enter a fret and hear it. */
  const enterFret = useCallback((fret: number, amend = false) => {
    audition.current = true
    editor.setFret(fret, { amend })
  }, [editor])

  const toggleTech = useCallback((t: Technique) => {
    const why = editor.techniqueBlocker(t)
    if (why) return say(`${TECH[t].name}: ${why}`)
    editor.toggleTechnique(t)
  }, [editor, say])

  // ---------- autosave ----------
  const flush = useCallback(async () => {
    window.clearTimeout(saveTimer.current)
    if (editor.version === savedVersion.current) return
    const v = editor.version
    setSaveState('saving')
    await saveRef.current(editor.score, firstSave.current)
    firstSave.current = false
    savedVersion.current = v
    setSaveState(editor.version === v ? 'saved' : 'pending')
  }, [editor])

  // ---------- render + overlay ----------
  const drawOverlay = useCallback(() => {
    const lookup = api.boundsLookup
    if (!lookup) return
    const c = editor.cursor
    const nodes: ReactNode[] = []
    // bars that do not add up to their time signature
    for (const bad of invalidBars(editor.score, c.track)) {
      const mb = lookup.findMasterBarByIndex(bad.bar)
      if (mb) nodes.push(<div key={'bad' + bad.bar} className={'edit-badbar ' + bad.status} style={pos(mb.visualBounds)} title={bad.status === 'over' ? 'Too long for the time signature' : 'Not full yet'} />)
    }
    // selected beats
    if (editor.hasSelection) {
      const bars = editor.score.tracks[c.track].staves[0].bars
      for (const r of editor.selectionRanges()) {
        for (let i = r.from; i <= r.to; i++) {
          const sb = lookup.findBeat(bars[r.bar].voices[0].beats[i])
          if (sb) nodes.push(<div key={`sel${r.bar}:${i}`} className="edit-sel" style={pos({ x: sb.visualBounds.x - 3, y: sb.barBounds.visualBounds.y, w: Math.max(14, sb.visualBounds.w + 6), h: sb.barBounds.visualBounds.h })} />)
        }
      }
    }
    const bb = lookup.findBeat(editor.beat)
    if (bb) {
      const col: Box = { x: bb.visualBounds.x - 3, y: bb.barBounds.visualBounds.y, w: Math.max(14, bb.visualBounds.w + 6), h: bb.barBounds.visualBounds.h }
      nodes.push(<div key="col" className="edit-col" style={pos(col)} />)
      const y = stringY(api, bb, c.string, editor.stringCount())
      if (y !== null) {
        const fret = editor.fret
        nodes.push(<div key="cell" className="edit-cell" style={pos({ x: col.x, y: y - 8, w: col.w, h: 16 })}>{fret ?? ''}</div>)
      }
    }
    overlayRef.current(<div className="edit-overlay">{nodes}</div>)
  }, [api, editor])

  /**
   * One render at a time. alphaTab lays out in a worker; when edits arrived faster than it
   * rendered, an older layout came back after the score had changed and referred to beats
   * that no longer existed ("reading 'id'"). Edits during a render only mark it pending; the
   * latest score is rendered as soon as the current render finishes.
   */
  const rendering = useRef(false)
  const renderPending = useRef(false)
  const renderStarted = useRef(0)
  const requestRender = useCallback(() => {
    // a render that never reported back (an alphaTab error) must not block editing
    if (rendering.current && Date.now() - renderStarted.current < 4000) { renderPending.current = true; return }
    rendering.current = true
    renderPending.current = false
    renderStarted.current = Date.now()
    api.renderScore(editor.score, [editor.cursor.track])
  }, [api, editor])

  useEffect(() => {
    const offs = [
      // postRenderFinished: the whole sheet is laid out, so the bounds lookup is complete
      api.postRenderFinished.on(() => {
        rendering.current = false
        if (renderPending.current) return requestRender()
        drawOverlay()
        if (audition.current) {
          audition.current = false
          const n = editor.beat.notes.find((x) => x.string === editor.cursor.string)
          if (n) try { api.playNote(n) } catch { /* player not ready yet */ }
        }
      }),
      // click a beat to move the cursor there; the string is the line nearest to the tap
      api.beatMouseDown.on((beat) => {
        const bar = beat.voice.bar
        let string: number | undefined
        const p = lastPointer.current
        const bb = api.boundsLookup?.findBeat(beat)
        if (p && bb && Date.now() - p.at < 1000) {
          const n = bar.staff.tuning.length
          let best = Infinity
          for (let s = 1; s <= n; s++) {
            const y = stringY(api, bb, s, n)
            if (y !== null && Math.abs(y - p.y) < best) { best = Math.abs(y - p.y); string = s }
          }
        }
        if (selectModeRef.current && bar.staff.track.index === editor.cursor.track) return editor.selectTo(bar.index, beat.index)
        editor.moveTo({ track: bar.staff.track.index, bar: bar.index, beat: beat.index, ...(string ? { string } : {}) })
      }),
      api.noteMouseDown.on((note) => {
        if (selectModeRef.current) return
        const bar = note.beat.voice.bar
        editor.moveTo({ track: bar.staff.track.index, bar: bar.index, beat: note.beat.index, string: note.string })
      }),
    ]
    let lastTrack = editor.cursor.track
    const off = editor.onChange(() => {
      setTick((t) => t + 1)
      if (editor.cursor.track !== lastTrack) { lastTrack = editor.cursor.track; trackRef.current?.(lastTrack) }
      if (renderedVersion.current !== editor.version) {
        renderedVersion.current = editor.version
        requestRender()
        setSaveState('pending')
        window.clearTimeout(saveTimer.current)
        saveTimer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS)
      } else drawOverlay()
    })
    // show the editor's own copy (empty bars split as needed, cursor drawn after render)
    renderedVersion.current = editor.version
    requestRender()
    return () => { offs.forEach((o) => o()); off() }
  }, [api, editor, drawOverlay, flush, requestRender])

  // remember where the tab was tapped (alphaTab's beat event has no position)
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const host = document.querySelector('.tab-host')
      if (!host || !(e.target instanceof Node) || !host.contains(e.target)) return
      const r = host.getBoundingClientRect()
      lastPointer.current = { y: e.clientY - r.top, at: Date.now() }
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [])

  // the track picked in the song view
  useEffect(() => { if (track !== editor.cursor.track) { editor.moveTo({ track }); requestRender() } }, [api, editor, track, requestRender])

  // save on leaving
  useEffect(() => () => { void flush(); overlayRef.current(null) }, [flush])

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return
      if (document.querySelector('.modal-backdrop, .dialog-backdrop')) return
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key
      let handled = true
      if (/^[0-9]$/.test(k) && !ctrl) {
        const c = editor.cursor
        const cell = `${c.track}:${c.bar}:${c.beat}:${c.string}`
        const n = Number(k)
        const prev = digit.current
        if (prev && prev.key === cell && Date.now() - prev.at < TWO_DIGIT_MS && prev.value * 10 + n <= 24) {
          enterFret(prev.value * 10 + n, true)
          digit.current = null
        } else {
          enterFret(n)
          digit.current = { at: Date.now(), key: cell, value: n }
        }
      } else if (k === 'ArrowRight' && e.shiftKey) editor.extendSelection(1)
      else if (k === 'ArrowLeft' && e.shiftKey) editor.extendSelection(-1)
      else if (k === 'ArrowRight') ctrl ? editor.moveBar(1) : editor.moveRight()
      else if (k === 'ArrowLeft') ctrl ? editor.moveBar(-1) : editor.moveLeft()
      else if (k === 'ArrowUp') editor.moveString(1)
      else if (k === 'ArrowDown') editor.moveString(-1)
      else if (k === 'Delete' || k === 'Backspace') ctrl ? editor.deleteBeat() : editor.clearNote()
      else if (k === 'Insert') editor.insertBeat(false)
      else if (k === '+' || k === '=') editor.stepDuration(1)
      else if (k === '-' || k === '_') editor.stepDuration(-1)
      else if (k === '.') editor.toggleDot()
      else if (k === 't' && !ctrl) editor.toggleTriplet()
      else if (k.toLowerCase() === 'r' && !ctrl) editor.makeRest()
      else if (!ctrl && !e.altKey && TECH_KEYS[k]) toggleTech(TECH_KEYS[k])
      else if (ctrl && k.toLowerCase() === 'z') e.shiftKey ? editor.redo() : editor.undo()
      else if (ctrl && k.toLowerCase() === 'y') editor.redo()
      else if (ctrl && k.toLowerCase() === 'c') editor.copyBar()
      else if (ctrl && k.toLowerCase() === 'v') editor.pasteBar()
      else if (k === 'Escape' && editor.hasSelection) editor.clearSelection()
      else if (k === 'Escape') { void flush(); exitRef.current() }
      else handled = false
      if (handled) { e.preventDefault(); e.stopPropagation() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [editor, flush, enterFret, toggleTech])

  // ---------- toolbar ----------
  const c = editor.cursor
  const beat = editor.beat
  // on the rests at the end of a bar, show the length the next typed note gets
  const rhythm = editor.shownRhythm
  const status = editor.barStatus()
  const bad = invalidBars(editor.score, c.track)
  const tuning = editor.score.tracks[c.track].staves[0].tuning
  const stringName = midiName(tuning[tuning.length - c.string])
  const mb = editor.score.masterBars[c.bar]

  async function askTimeSignature() {
    const v = await ask.prompt('Time signature from this bar on (for example 3/4, 6/8)', `${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator}`, 'Set')
    const m = v?.trim().match(/^(\d+)\s*\/\s*(\d+)$/)
    if (m) editor.setTimeSignature(Number(m[1]), Number(m[2]))
  }
  async function askTempo() {
    const current = mb.tempoAutomations[0]?.value ?? editor.score.tempo
    const v = await ask.prompt(`Tempo (BPM) from bar ${c.bar + 1}`, String(Math.round(current)), 'Set', { numeric: true })
    if (v && Number(v) > 0) editor.setTempo(Math.round(Number(v)))
  }
  async function fretPrompt() {
    const v = await ask.prompt(`Fret on string ${stringName} (0–24)`, editor.fret === null ? '' : String(editor.fret), 'Set', { numeric: true })
    if (v !== null && v.trim() !== '') enterFret(Number(v))
  }

  return (
    <div className="edit-bar" role="toolbar" aria-label="Tab editor">
      <div className="edit-tools">
      <div className="group">
        <button className="primary" onClick={() => { void flush(); onExit() }} title="Leave edit mode (Esc)">✓ Done</button>
        <button disabled={!editor.canUndo} onClick={() => editor.undo()} title={`Undo${editor.undoLabel ? ' ' + editor.undoLabel : ''} (Ctrl+Z)`}>↶</button>
        <button disabled={!editor.canRedo} onClick={() => editor.redo()} title="Redo (Ctrl+Y)">↷</button>
      </div>
      <div className="group">
        <button onClick={fretPrompt} title="Fret on this string (or type the number)">Fret…</button>
        <button onClick={() => editor.clearNote()} title="Clear note (Delete)">✕</button>
        <button onClick={() => editor.makeRest()} title="Rest (R)">Rest</button>
      </div>
      <div className="group" aria-label="Note length">
        {DURATIONS.slice(0, 6).map((d) => (
          <button key={d} className={rhythm.duration === d ? 'on' : ''} onClick={() => editor.setDuration(d)} title={`${DURATION_NAMES[d]} note (+ / −)`}>{DURATION_SYMBOLS[d]}</button>
        ))}
        <button className={rhythm.dots ? 'on' : ''} onClick={() => editor.toggleDot()} title="Dotted (.)">•</button>
        <button className={rhythm.triplet ? 'on' : ''} onClick={() => editor.toggleTriplet()} title="Triplet (t)">3</button>
      </div>
      <div className="group">
        <button onClick={() => editor.insertBeat(false)} title="Insert a beat here (Insert)">+Beat</button>
        <button onClick={() => editor.deleteBeat()} title="Delete this beat (Ctrl+Delete)">−Beat</button>
        <button onClick={() => editor.insertBar(true)} title="Add a bar after this one">+Bar</button>
        <button onClick={() => editor.deleteBar()} title="Delete this bar">−Bar</button>
        <button onClick={() => editor.copyBar()} title="Copy this bar (Ctrl+C)">Copy</button>
        <button disabled={!editor.clipboard} onClick={() => editor.pasteBar()} title="Paste over this bar (Ctrl+V)">Paste</button>
      </div>
      <div className="group" aria-label="Techniques">
        {TECHNIQUES.map((t) => (
          <button key={t} className={editor.hasTechnique(t) ? 'on' : ''} onClick={() => toggleTech(t)} title={`${TECH[t].name} (${TECH[t].key})`}>{TECH[t].label}</button>
        ))}
      </div>
      <div className="group">
        <button className={pad ? 'on' : ''} onClick={() => setPad(!pad)} title="On-screen fret pad">Pad</button>
        <button className={selectMode ? 'on' : ''} onClick={() => { if (selectMode) editor.clearSelection(); setSelectMode(!selectMode) }} title="Select several beats: click the first, then the last (or Shift+← →)">Select</button>
        <button onClick={() => setTrackDialog(true)} title="Track name, tuning, capo; add or delete tracks">Track…</button>
        <button onClick={askTimeSignature} title="Time signature">{mb.timeSignatureNumerator}/{mb.timeSignatureDenominator}</button>
        <button onClick={askTempo} title="Tempo marking at this bar">Tempo…</button>
      </div>
      </div>
      <div className="edit-status" aria-live="polite">
        <span>Bar {c.bar + 1} · beat {c.beat + 1} · string {stringName} · {editor.fret === null ? (beat.notes.length ? '—' : 'rest') : `fret ${editor.fret}`} · {editor.onTrailingRest && !editor.hasSelection ? 'next: ' : ''}{DURATION_NAMES[rhythm.duration] ?? rhythm.duration}{rhythm.dots ? ' dotted' : ''}{rhythm.triplet ? ' triplet' : ''}</span>
        {status !== 'ok' && <span className={status === 'over' ? 'bad' : 'warn'}>&nbsp;· bar {status === 'over' ? 'too long' : 'not full'}</span>}
        {bad.length > 0 && <span className="warn">&nbsp;· {bad.length} bar{bad.length > 1 ? 's' : ''} to fix</span>}
        {editor.hasSelection && <span className="sel">&nbsp;· {editor.selectedCount} beats selected <button className="mini" onClick={() => editor.clearSelection()} title="Clear the selection (Esc)">✕</button></span>}
        {hint && <span className="warn">&nbsp;· {hint}</span>}
        <span>&nbsp;· {saveState === 'saved' ? 'saved' : saveState === 'saving' ? 'saving…' : 'unsaved'}</span>
      </div>
      <div className="edit-help">Type frets · ←→ beats · ↑↓ strings · Shift+←→ select beats · +/− length · . dot · t triplet · r rest · Del clear · h s b v p x l a, Shift+T/S/P techniques · Ctrl+Z/Y undo/redo · Ctrl+C/V bar · Esc done</div>
      {pad && (
        <div className="fret-pad" aria-label="Fret pad">
          <div className="pad-rhythm" aria-label="Note length">
            {DURATIONS.slice(0, 6).map((d) => (
              <button key={d} className={rhythm.duration === d ? 'on' : ''} onClick={() => editor.setDuration(d)} title={`${DURATION_NAMES[d]} note`}>{DURATION_SYMBOLS[d]}</button>
            ))}
            <button className={rhythm.dots ? 'on' : ''} onClick={() => editor.toggleDot()} title="Dotted">•</button>
            <button className={rhythm.triplet ? 'on' : ''} onClick={() => editor.toggleTriplet()} title="Triplet">3</button>
            <button onClick={() => editor.makeRest()} title="Rest">𝄽</button>
          </div>
          <div className="pad-nav">
            <button className={selectMode ? 'on' : ''} onClick={() => { if (selectMode) editor.clearSelection(); setSelectMode(!selectMode) }} title="Select several beats: tap the first, then the last">Select</button>
            <button onClick={() => editor.moveLeft()} title="Previous beat">←</button>
            <button onClick={() => editor.moveString(1)} title="Higher string">↑</button>
            <button onClick={() => editor.moveString(-1)} title="Lower string">↓</button>
            <button onClick={() => editor.moveRight()} title="Next beat (adds beats and bars at the end)">→</button>
            <button onClick={() => editor.clearNote()} title="Clear note">⌫</button>
          </div>
          <div className="pad-frets">
            {Array.from({ length: 25 }, (_, f) => (
              <button key={f} className={editor.fret === f ? 'on' : ''} onClick={() => enterFret(f)}>{f}</button>
            ))}
          </div>
        </div>
      )}
      {trackDialog && <TrackDialog editor={editor} onClose={() => setTrackDialog(false)} />}
    </div>
  )
}

function pos(b: Box) {
  return { left: b.x, top: b.y, width: b.w, height: b.h }
}

/**
 * Height of a string's line in this beat's bar. alphaTab draws the highest string on top.
 * From a note already in the bar when there is one (exact), else from the bar's tab staff
 * area, whose lines are evenly spaced from top to bottom.
 */
function stringY(api: alphaTab.AlphaTabApi, bb: alphaTab.rendering.BeatBounds, string: number, strings: number): number | null {
  const spacing = (api.settings.display.resources.engravingSettings.tabLineSpacing || 10) * api.settings.display.scale
  for (const beat of bb.barBounds.beats) {
    for (const nb of beat.notes ?? []) {
      const h = nb.noteHeadBounds
      return h.y + h.h / 2 - (string - nb.note.string) * spacing
    }
  }
  const area = bb.barBounds.visualBounds
  if (area.h <= 0) return null
  // without notes: lines spread over the staff area
  const top = area.y + (area.h - (strings - 1) * spacing) / 2
  return top + (strings - string) * spacing
}

function midiName(m: number) {
  const N = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  return N[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1)
}

export type { Cursor }
export { D as DurationEnum }
