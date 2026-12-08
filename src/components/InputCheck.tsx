import { useEffect, useRef, useState } from 'react'
import type { Recorder } from '../audio/recorder'
import { detectPitch, hzToNote } from '../audio/pitch'
import { midiToNoteName, noteNameToMidi } from '../core/model/tunings'

/**
 * Live input check: level meter with "too quiet / good / too loud" zones and a
 * tuner that shows the note it hears against the chosen reference pitch and tuning.
 */

const FLOOR_DB = -60
const QUIET_DB = -40 // peaks below this are too weak for reliable recognition
const HOT_DB = -3 // peaks above this are close to clipping

const toDb = (v: number) => (v > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(v)) : FLOOR_DB)
const pct = (db: number) => ((db - FLOOR_DB) / -FLOOR_DB) * 100

export function InputCheck(props: { recorder: Recorder; a4: number; tuning: string[]; compact?: boolean }) {
  const { recorder, a4, tuning, compact } = props
  const [db, setDb] = useState(FLOOR_DB)
  const [peakDb, setPeakDb] = useState(FLOOR_DB)
  const [note, setNote] = useState<{ name: string; cents: number; string: string | null } | null>(null)
  const peak = useRef({ db: FLOOR_DB, at: 0 })
  const recentPitch = useRef<number[]>([])
  const stringMidis = tuning.map(noteNameToMidi)

  useEffect(() => {
    let raf = 0
    let last = 0
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick)
      if (t - last < 50) return
      last = t
      const { data, sampleRate } = recorder.samples()
      let p = 0
      for (const v of data) p = Math.max(p, Math.abs(v))
      const level = toDb(p)
      setDb(level)
      if (level >= peak.current.db || t - peak.current.at > 1500) peak.current = { db: level, at: t }
      setPeakDb(peak.current.db)

      if (level > QUIET_DB - 6) {
        const r = detectPitch(data, sampleRate)
        if (r && r.clarity > 0.8) {
          // Median of the last few readings keeps the display steady.
          const arr = [...recentPitch.current, r.hz].slice(-5)
          recentPitch.current = arr
          const hz = [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)]
          const n = hzToNote(hz, a4)
          const openIdx = stringMidis.indexOf(n.midi)
          setNote({ name: midiToNoteName(n.midi), cents: n.cents, string: openIdx >= 0 ? `open string ${openIdx + 1}` : null })
          return
        }
      }
      recentPitch.current = []
      if (level < QUIET_DB - 10) setNote(null)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder, a4, tuning.join(',')])

  const status = peakDb >= HOT_DB ? 'hot' : peakDb >= QUIET_DB ? 'good' : peakDb > FLOOR_DB + 2 ? 'quiet' : 'silent'
  const message = {
    silent: 'No signal. Check the cable or mic, and that the right input is selected.',
    quiet: 'Too quiet for good recognition. Turn up the instrument or the input gain, or move closer to the mic.',
    good: 'Good level. Play your loudest part: the bar should stay out of the red.',
    hot: 'Too loud: the signal is clipping. Lower the input gain or the instrument volume.',
  }[status]

  return (
    <div className={`input-check ${compact ? 'compact' : ''}`}>
      <div className="level-meter" title={`${Math.round(db)} dBFS`}>
        <div className="zone quiet" style={{ width: `${pct(QUIET_DB)}%` }} />
        <div className="zone good" style={{ left: `${pct(QUIET_DB)}%`, width: `${pct(HOT_DB) - pct(QUIET_DB)}%` }} />
        <div className="zone hot" style={{ left: `${pct(HOT_DB)}%`, right: 0 }} />
        <div className={`level ${status}`} style={{ width: `${pct(db)}%` }} />
        <div className="peak" style={{ left: `${pct(peakDb)}%` }} />
      </div>
      <div className="level-row">
        <span className={`level-status ${status}`}>{status === 'good' ? '✓ ' : status === 'hot' ? '⚠ ' : ''}{message}</span>
        <span className="level-db">{peakDb <= FLOOR_DB + 0.5 ? '—' : `${Math.round(peakDb)} dB`}</span>
      </div>
      {!compact && (
        <div className="tuner">
          {note ? (
            <>
              <span className="tuner-note">{note.name}</span>
              <span className={`tuner-cents ${Math.abs(note.cents) <= 10 ? 'in-tune' : ''}`}>
                {note.cents === 0 ? 'in tune' : `${note.cents > 0 ? '+' : ''}${note.cents} cents`}
              </span>
              <span className="muted">at A4 = {a4} Hz{note.string ? ` · ${note.string}` : ''}</span>
            </>
          ) : (
            <span className="muted">Tuner: play a single open string to check your tuning and reference pitch.</span>
          )}
        </div>
      )}
    </div>
  )
}
