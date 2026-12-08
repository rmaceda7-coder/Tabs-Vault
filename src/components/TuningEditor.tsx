import { useState } from 'react'
import type { Instrument } from '../core/model/newSong'
import { getTuning, NOTE_NAMES, noteNameToMidi, saveCustomTuning, type TuningPreset } from '../core/model/tunings'

/** Create a custom tuning (saved on this device and offered in every tuning list). */
export function TuningEditor(props: { base: string; onClose: () => void; onSaved: (name: string) => void }) {
  const start: TuningPreset = getTuning(props.base)
  const [instrument, setInstrument] = useState<Instrument>(start.instrument)
  // Edited low string first, which is how players usually read a tuning.
  const [strings, setStrings] = useState<string[]>([...start.notes].reverse())
  const [name, setName] = useState('')

  const parse = (n: string) => /^([A-G]#?)(\d)$/.exec(n) ?? ['', 'E', '2']
  const setString = (i: number, note: string, octave: string) => setStrings(strings.map((s, j) => (j === i ? `${note}${octave}` : s)))

  function resize(count: number) {
    if (count > strings.length) {
      // New string(s) above the current highest, a fourth higher each.
      const next = [...strings]
      while (next.length < count) {
        const top = noteNameToMidi(next[next.length - 1] ?? 'E2') + 5
        next.push(NOTE_NAMES[top % 12] + (Math.floor(top / 12) - 1))
      }
      setStrings(next)
    } else {
      setStrings(strings.slice(0, count))
    }
  }

  const valid = name.trim().length > 0 && strings.length > 0
  const midis = strings.map(noteNameToMidi)
  const ascending = midis.every((m, i) => i === 0 || m > midis[i - 1])

  function save() {
    const finalName = name.trim()
    saveCustomTuning(finalName, { instrument, notes: [...strings].reverse() })
    props.onSaved(finalName)
  }

  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Custom tuning</h2>
        <label>Name<input autoFocus value={name} placeholder="e.g. My bass D standard @432" onChange={(e) => setName(e.target.value)} /></label>
        <div className="row">
          <label>Instrument
            <select value={instrument} onChange={(e) => setInstrument(e.target.value as Instrument)}>
              <option value="bass">Bass</option>
              <option value="guitar">Guitar</option>
            </select>
          </label>
          <label>Strings
            <select value={strings.length} onChange={(e) => resize(+e.target.value)}>
              {[4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
        <h3>Open strings, lowest first</h3>
        <div className="tuning-strings">
          {strings.map((s, i) => {
            const [, note, octave] = parse(s)
            return (
              <div className="row" key={i}>
                <span className="muted string-label">String {strings.length - i}</span>
                <select value={note} onChange={(e) => setString(i, e.target.value, octave)}>
                  {NOTE_NAMES.map((n) => <option key={n}>{n}</option>)}
                </select>
                <select value={octave} onChange={(e) => setString(i, note, e.target.value)}>
                  {[0, 1, 2, 3, 4, 5].map((o) => <option key={o} value={String(o)}>octave {o}</option>)}
                </select>
              </div>
            )
          })}
        </div>
        <p className="muted">Octaves: on a 4-string bass in standard tuning the low E is E1; on a guitar it is E2.</p>
        {!ascending && <div className="error">Each string should be higher than the one below it. Check the octaves.</div>}
        <div className="actions">
          <button onClick={props.onClose}>Cancel</button>
          <button className="primary" disabled={!valid || !ascending} onClick={save}>Save tuning</button>
        </div>
      </div>
    </div>
  )
}
