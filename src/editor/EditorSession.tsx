import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import * as alphaTab from '@coderline/alphatab'
import { ask } from '../components/Dialogs'
import { loadScore } from '../core/io/gp'
import { DURATIONS, TabEditor, invalidBars, type Cursor } from './engine'

const D = alphaTab.model.Duration
const DURATION_NAMES: Record<number, string> = { 1: 'whole', 2: 'half', 4: 'quarter', 8: '8th', 16: '16th', 32: '32nd', 64: '64th' }
const DURATION_SYMBOLS: Record<number, string> = { 1: '𝅝', 2: '𝅗𝅥', 4: '♩', 8: '♪', 16: '𝅘𝅥𝅯', 32: '𝅘𝅥𝅰', 64: '𝅘𝅥𝅱' }
/** Two digits typed within this time on the same cell make one fret (1, 2 → 12). */
const TWO_DIGIT_MS = 700
/** Autosave this long after the last edit. */
const AUTOSAVE_MS = 1200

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
}

interface Box { x: number; y: number; w: number; h: number }

/**
 * Edit mode of the song view: owns a TabEditor over a fresh copy of the song, re-renders the
 * tab after every edit, draws the cursor and the bars that do not add up, takes keyboard and
 * click input, and autosaves.
 */
export function EditorSession({ api, gp, track, save, setOverlay, onExit }: EditorSessionProps) {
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

  useEffect(() => {
    const offs = [
      api.renderFinished.on(() => drawOverlay()),
      // click a beat or a note to move the cursor there
      api.beatMouseDown.on((beat) => {
        const bar = beat.voice.bar
        editor.moveTo({ track: bar.staff.track.index, bar: bar.index, beat: beat.index })
      }),
      api.noteMouseDown.on((note) => {
        const bar = note.beat.voice.bar
        editor.moveTo({ track: bar.staff.track.index, bar: bar.index, beat: note.beat.index, string: note.string })
      }),
    ]
    const off = editor.onChange(() => {
      setTick((t) => t + 1)
      if (renderedVersion.current !== editor.version) {
        renderedVersion.current = editor.version
        api.renderScore(editor.score, [editor.cursor.track])
        setSaveState('pending')
        window.clearTimeout(saveTimer.current)
        saveTimer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS)
      } else drawOverlay()
    })
    // show the editor's own copy (empty bars split as needed, cursor drawn after render)
    renderedVersion.current = editor.version
    api.renderScore(editor.score, [editor.cursor.track])
    return () => { offs.forEach((o) => o()); off() }
  }, [api, editor, drawOverlay, flush])

  // the track picked in the song view
  useEffect(() => { if (track !== editor.cursor.track) { editor.moveTo({ track }); api.renderScore(editor.score, [track]) } }, [api, editor, track])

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
          editor.setFret(prev.value * 10 + n, { amend: true })
          digit.current = null
        } else {
          editor.setFret(n)
          digit.current = { at: Date.now(), key: cell, value: n }
        }
      } else if (k === 'ArrowRight') ctrl ? editor.moveBar(1) : editor.moveRight()
      else if (k === 'ArrowLeft') ctrl ? editor.moveBar(-1) : editor.moveLeft()
      else if (k === 'ArrowUp') editor.moveString(1)
      else if (k === 'ArrowDown') editor.moveString(-1)
      else if (k === 'Delete' || k === 'Backspace') ctrl ? editor.deleteBeat() : editor.clearNote()
      else if (k === 'Insert') editor.insertBeat(false)
      else if (k === '+' || k === '=') editor.stepDuration(1)
      else if (k === '-' || k === '_') editor.stepDuration(-1)
      else if (k === '.') editor.toggleDot()
      else if (k.toLowerCase() === 't' && !ctrl) editor.toggleTriplet()
      else if (k.toLowerCase() === 'r' && !ctrl) editor.makeRest()
      else if (ctrl && k.toLowerCase() === 'z') e.shiftKey ? editor.redo() : editor.undo()
      else if (ctrl && k.toLowerCase() === 'y') editor.redo()
      else if (ctrl && k.toLowerCase() === 'c') editor.copyBar()
      else if (ctrl && k.toLowerCase() === 'v') editor.pasteBar()
      else if (k === 'Escape') { void flush(); exitRef.current() }
      else handled = false
      if (handled) { e.preventDefault(); e.stopPropagation() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [editor, flush])

  // ---------- toolbar ----------
  const c = editor.cursor
  const beat = editor.beat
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
    if (v !== null && v.trim() !== '') editor.setFret(Number(v))
  }

  return (
    <div className="edit-bar" role="toolbar" aria-label="Tab editor">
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
          <button key={d} className={beat.duration === d ? 'on' : ''} onClick={() => editor.setDuration(d)} title={`${DURATION_NAMES[d]} note (+ / −)`}>{DURATION_SYMBOLS[d]}</button>
        ))}
        <button className={beat.dots ? 'on' : ''} onClick={() => editor.toggleDot()} title="Dotted (.)">•</button>
        <button className={beat.tupletNumerator === 3 ? 'on' : ''} onClick={() => editor.toggleTriplet()} title="Triplet (T)">3</button>
      </div>
      <div className="group">
        <button onClick={() => editor.insertBeat(false)} title="Insert a beat here (Insert)">+Beat</button>
        <button onClick={() => editor.deleteBeat()} title="Delete this beat (Ctrl+Delete)">−Beat</button>
        <button onClick={() => editor.insertBar(true)} title="Add a bar after this one">+Bar</button>
        <button onClick={() => editor.deleteBar()} title="Delete this bar">−Bar</button>
        <button onClick={() => editor.copyBar()} title="Copy this bar (Ctrl+C)">Copy</button>
        <button disabled={!editor.clipboard} onClick={() => editor.pasteBar()} title="Paste over this bar (Ctrl+V)">Paste</button>
      </div>
      <div className="group">
        <button onClick={askTimeSignature} title="Time signature">{mb.timeSignatureNumerator}/{mb.timeSignatureDenominator}</button>
        <button onClick={askTempo} title="Tempo marking at this bar">Tempo…</button>
      </div>
      <div className="group edit-status" aria-live="polite">
        <span>Bar {c.bar + 1} · beat {c.beat + 1} · string {stringName} · {editor.fret === null ? (beat.notes.length ? '—' : 'rest') : `fret ${editor.fret}`} · {DURATION_NAMES[beat.duration] ?? beat.duration}{beat.dots ? ' dotted' : ''}{beat.tupletNumerator === 3 ? ' triplet' : ''}</span>
        {status !== 'ok' && <span className={status === 'over' ? 'bad' : 'warn'}>&nbsp;· bar {status === 'over' ? 'too long' : 'not full'}</span>}
        {bad.length > 0 && <span className="warn">&nbsp;· {bad.length} bar{bad.length > 1 ? 's' : ''} to fix</span>}
        <span>&nbsp;· {saveState === 'saved' ? 'saved' : saveState === 'saving' ? 'saving…' : 'unsaved'}</span>
      </div>
      <div className="edit-help">Type frets · ←→ beats · ↑↓ strings · +/− length · . dot · T triplet · R rest · Del clear · Ctrl+Z/Y undo/redo · Ctrl+C/V bar · Esc done</div>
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
