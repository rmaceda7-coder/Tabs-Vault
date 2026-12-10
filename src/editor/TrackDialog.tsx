import { useState } from 'react'
import { getTunings, midiToNoteName, noteNameToMidi } from '../core/model/tunings'
import type { TabEditor, TrackSpec } from './engine'

/** GM programs for new tracks. */
const PROGRAM = { guitar: 27, bass: 33 } as const

/**
 * Track settings for the editor (Step 5): name, tuning (presets and custom tunings), capo,
 * add a track, delete this track.
 */
export function TrackDialog({ editor, onClose }: { editor: TabEditor; onClose: () => void }) {
  const tunings = getTunings()
  const current = editor.tuning
  const currentName = Object.entries(tunings).find(([, t]) => sameTuning(t.notes, current))?.[0] ?? ''
  const [name, setName] = useState(editor.track.name)
  const [tuning, setTuning] = useState(currentName)
  const [capo, setCapo] = useState(editor.capo)
  const [newName, setNewName] = useState('')
  const [newTuning, setNewTuning] = useState(currentName || Object.keys(tunings)[0])
  const canDelete = editor.score.tracks.length > 1

  function apply() {
    editor.setTrackName(name)
    if (tuning && tuning !== currentName) editor.setTuning(tunings[tuning].notes.map(noteNameToMidi))
    if (capo !== editor.capo) editor.setCapo(capo)
    onClose()
  }

  function add() {
    const preset = tunings[newTuning]
    if (!preset) return
    const spec: TrackSpec = {
      name: newName.trim() || (preset.instrument === 'bass' ? 'Bass' : 'Guitar'),
      program: PROGRAM[preset.instrument],
      tuning: preset.notes.map(noteNameToMidi),
    }
    editor.addTrack(spec)
    onClose()
  }

  function remove() {
    editor.removeTrack()
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Track</h2>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Tuning
          <select value={tuning} onChange={(e) => setTuning(e.target.value)}>
            {!currentName && <option value="">{current.map(midiToNoteName).join(' ')} (current)</option>}
            {Object.keys(tunings).map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <p className="muted">Strings (high → low): {(tuning ? tunings[tuning].notes : current.map(midiToNoteName)).join(' ')}. Frets stay as they are; notes on strings a new tuning does not have are removed.</p>
        <label>Capo (fret)<input type="number" inputMode="numeric" min={0} max={12} value={capo} onChange={(e) => setCapo(Math.max(0, Math.min(12, Number(e.target.value) || 0)))} /></label>
        <div className="actions">
          {canDelete && <button className="danger" onClick={remove}>Delete this track</button>}
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={apply}>Apply</button>
        </div>
        <hr />
        <h3>Add a track</h3>
        <label>Name<input value={newName} placeholder="Bass, Guitar 2…" onChange={(e) => setNewName(e.target.value)} /></label>
        <label>Tuning
          <select value={newTuning} onChange={(e) => setNewTuning(e.target.value)}>
            {Object.keys(tunings).map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <div className="actions"><button onClick={add}>+ Add track</button></div>
      </div>
    </div>
  )
}

function sameTuning(notes: string[], midi: number[]) {
  return notes.length === midi.length && notes.every((n, i) => noteNameToMidi(n) === midi[i])
}
