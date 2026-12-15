import { useEffect, useMemo, useState } from 'react'
import type * as alphaTab from '@coderline/alphatab'
import { useApp } from './store'
import { ask } from '../components/Dialogs'
import { TabViewer } from '../components/TabViewer'
import { exportGp7, loadScore, summarize } from '../core/io/gp'
import { addScoreToLibrary } from '../core/io/library'
import { uniqueTitle } from '../core/io/titles'
import { getTunings } from '../core/model/tunings'
import { getSong, saveSong } from '../db/repo'
import { TabEditor } from '../editor/engine'
import { pickFiles, readableBaseName } from '../platform/files'
import { guessTuning, parseAsciiTab } from '../import/asciiTab'
import { countNotes, type NoteValue } from '../import/tabSong'
import { defaultTuning, tabSongToScore } from '../import/toScore'

/**
 * Text tab → song: paste a text tab (or open a .txt), check the preview, then save it.
 * Text tabs carry no rhythm, so notes get the chosen length and the rhythm is fixed in the
 * editor. Nothing is saved until Save or Add to a song.
 */

const TIME_SIGS: Record<string, [number, 2 | 4 | 8]> = { '4/4': [4, 4], '3/4': [3, 4], '2/4': [2, 4], '6/8': [6, 8], '5/4': [5, 4], '7/8': [7, 8] }
const FROM_TAB = '__tab'

const EXAMPLE = `Paste a text tab here, for example:

F  ------------------------------
C  ---------5--------------------
G ----4--5----5--0--1(x6)--4--0--   X4
D ------------------------------

or

e|-------------|
B|-------------|
G|-------------|
D|-----2-------|
A|--2--2--5h7--|
E|--0--0-------|`

/** The tuning last used for Audio → tab (the creator's D-standard bass), if any. */
function lastAudioTuning(): string | null {
  try {
    const raw = localStorage.getItem('tv.audioSetup')
    return raw ? (JSON.parse(raw) as { tuning?: string }).tuning ?? null : null
  } catch {
    return null
  }
}

export function TabImport({ initialText = '', fileName = '' }: { initialText?: string; fileName?: string }) {
  const { go, bands, songs, refresh } = useApp()
  const [text, setText] = useState(initialText)
  const [parsedText, setParsedText] = useState(initialText)
  const [title, setTitle] = useState(readableBaseName(fileName))
  /** the title taken from the last file, replaced when another file is opened */
  const [autoTitle, setAutoTitle] = useState(readableBaseName(fileName))
  const [bandId, setBandId] = useState('')
  const [picked, setPicked] = useState<string>('')
  const [tuningTouched, setTuningTouched] = useState(false)
  const [timeSig, setTimeSig] = useState('4/4')
  const [value, setValue] = useState<NoteValue>(8)
  const [tempo, setTempo] = useState(120)
  const [api, setApi] = useState<alphaTab.AlphaTabApi | null>(null)
  const [error, setError] = useState<string | null>(null)
  const tunings = useMemo(() => getTunings(), [])

  // Parse shortly after typing stops.
  useEffect(() => {
    const t = setTimeout(() => setParsedText(text), 300)
    return () => clearTimeout(t)
  }, [text])

  const song = useMemo(() => (parsedText.trim() ? parseAsciiTab(parsedText, tunings) : null), [parsedText, tunings])
  const track = song?.tracks[0]
  const strings = track?.strings ?? 0
  const tabTuning = track?.labels ? guessTuning(track.labels, tunings) : null

  // Tunings to offer: those with the tab's string count, plus the one written in the tab.
  const options = useMemo(() => Object.entries(tunings).filter(([, p]) => !strings || p.notes.length === strings), [tunings, strings])

  // Follow the tab's string names (or the last Audio → tab tuning) until the user picks one.
  const autoTuning = (() => {
    if (!strings) return ''
    if (tabTuning) return tabTuning.name || FROM_TAB
    const last = lastAudioTuning()
    if (last && tunings[last]?.notes.length === strings) return last
    return options[0]?.[0] ?? FROM_TAB
  })()
  const tuning = tuningTouched && (picked === FROM_TAB || tunings[picked]?.notes.length === strings) ? picked : autoTuning

  const chosen = tuning === FROM_TAB || !tunings[tuning]
    ? { notes: tabTuning?.notes ?? defaultTuning(strings).notes, instrument: strings <= 5 ? 'bass' as const : 'guitar' as const }
    : tunings[tuning]
  const chosenKey = chosen.notes.join(' ')

  const built = useMemo(() => {
    if (!song || !track || countNotes(song) === 0) return null
    try {
      return tabSongToScore(song, {
        title: title.trim() || 'Untitled',
        tempo,
        timeSignature: TIME_SIGS[timeSig],
        defaultValue: value,
        tracks: [{ tuning: chosen.notes.length === strings ? chosen.notes : undefined, instrument: chosen.instrument }],
      })
    } catch (e) {
      console.error(e)
      return { error: e instanceof Error ? e.message : String(e) }
    }
  }, [song, track, strings, title, tempo, timeSig, value, chosenKey, chosen.instrument]) // eslint-disable-line react-hooks/exhaustive-deps

  const ok = built && 'score' in built ? built : null
  const previewGp = useMemo(() => (ok ? exportGp7(ok.score) : null), [ok])
  const warnings = [...(song?.warnings ?? []), ...(ok?.warnings ?? [])]
  const hasBarLines = !!track?.bars.some((b) => b.measured)
  const hasUnmeasured = !!track?.bars.some((b) => !b.measured)

  async function openFile() {
    setError(null)
    try {
      const files = await pickFiles({ multiple: false, extensions: ['txt', 'tab', 'text'], filterName: 'Text tabs' })
      if (!files.length) return
      const content = new TextDecoder().decode(files[0].bytes)
      setText(content)
      setParsedText(content)
      if (!title.trim() || title === autoTitle) {
        const t = readableBaseName(files[0].name)
        setTitle(t)
        setAutoTitle(t)
      }
    } catch (e) {
      setError(`Could not open the file: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  function songNotes(): string {
    const parts = ['Imported from a text tab.']
    if (song?.notes?.length) parts.push(song.notes.join('\n'))
    return parts.join('\n')
  }

  async function save() {
    if (!ok) return
    const titles = songs.map((x) => x.title)
    const suggested = uniqueTitle(title.trim() || 'Text tab', titles)
    const entered = await ask.prompt('Name this tab for your library', suggested, 'Save')
    if (entered === null) return
    const name = entered.trim() ? uniqueTitle(entered, titles) : suggested
    ok.score.title = name
    const id = await addScoreToLibrary(ok.score, bandId || null, { tags: ['from text'], notes: songNotes() })
    await refresh()
    go({ name: 'song', id })
  }

  async function addToSong() {
    if (!ok) return
    if (songs.length === 0) return void ask.alert('Your library has no songs yet. Use Save to library instead.')
    const id = await ask.choose('Add this tab as a new track of which song?',
      [...songs].sort((a, b) => a.title.localeCompare(b.title)).map((x) => ({ value: x.id, label: x.title })))
    if (!id) return
    const stored = await getSong(id)
    if (!stored) return
    const name = await ask.prompt('Name of the new track', title.trim() || (chosen.instrument === 'bass' ? 'Bass' : 'Guitar'), 'Add')
    if (name === null) return
    const ed = new TabEditor(loadScore(stored.gp))
    ed.addTrackFrom(ok.score, 0, name.trim() || 'Text tab')
    await saveSong({ ...stored.meta, tracks: summarize(ed.score).tracks, updatedAt: Date.now() }, exportGp7(ed.score))
    await refresh()
    go({ name: 'song', id })
  }

  async function back() {
    if (text.trim() && !(await ask.confirm('Leave without saving this tab?', { okLabel: 'Leave' }))) return
    api?.stop()
    go({ name: 'library' })
  }

  return (
    <div className="audio-import tab-import">
      <header className="song-header">
        <button onClick={back}>← Library</button>
        <div className="song-head-title">
          <h1>Text tab → song</h1>
          <span className="muted">Paste a text tab, check it, then save it</span>
        </div>
        <button disabled={!ok} onClick={addToSong} title="Add as a new track of a song in your library">Add to a song…</button>
        <button className="primary" disabled={!ok} onClick={save}>Save to library</button>
      </header>

      <div className="audio-body">
        <section className="audio-settings">
          <label>Title<input value={title} placeholder="Untitled" onChange={(e) => setTitle(e.target.value)} /></label>
          <label>Band
            <select value={bandId} onChange={(e) => setBandId(e.target.value)}>
              <option value="">No band</option>
              {bands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <label>Instrument and tuning
            <select value={tuning} onChange={(e) => { setPicked(e.target.value); setTuningTouched(true) }} disabled={!strings}>
              {!strings && <option value="">Paste a tab first</option>}
              {options.map(([k]) => <option key={k} value={k}>{k}</option>)}
              {strings > 0 && <option value={FROM_TAB}>As written in the tab{tabTuning && !tabTuning.name ? ` (${[...tabTuning.notes].reverse().join(' ')})` : ''}</option>}
            </select>
            <span className="hint-line">
              {strings > 0 && `${strings} strings · ${[...chosen.notes].reverse().join(' ')} (low → high)`}
              {tabTuning?.name && tuning === tabTuning.name && !tuningTouched && ' · from the string names'}
            </span>
          </label>
          <div className="row">
            <label>Time signature
              <select value={timeSig} onChange={(e) => setTimeSig(e.target.value)}>
                {Object.keys(TIME_SIGS).map((k) => <option key={k}>{k}</option>)}
              </select>
            </label>
            <label>Tempo
              <input type="number" min={30} max={300} value={tempo} onChange={(e) => setTempo(Math.max(30, Math.min(300, +e.target.value || 120)))} />
            </label>
          </div>
          <label title="Text tabs have no rhythm: every note gets this length">Note length
            <select value={value} onChange={(e) => setValue(Number(e.target.value) as NoteValue)} disabled={!hasUnmeasured}>
              <option value={4}>Quarter notes</option>
              <option value={8}>8th notes</option>
              <option value={16}>16th notes</option>
            </select>
            <span className="hint-line">
              {hasUnmeasured ? 'Every note gets this length; fix the rhythm in the editor' : hasBarLines ? 'Bars with bar lines fit their notes' : ' '}
            </span>
          </label>
        </section>

        {error && <div className="error">{error}</div>}

        <div className="tab-import-panes">
          <section className="tab-import-source">
            <div className="row">
              <button onClick={openFile}>📁 Open text file…</button>
              {text && <button className="ghost" onClick={() => { setText(''); setParsedText('') }}>Clear</button>}
              <span className="muted small">{ok ? `${ok.notes} notes · ${ok.bars} bars` : song && song.tracks.length > 0 ? 'No notes found' : ''}</span>
            </div>
            <textarea className="tab-text" value={text} spellCheck={false} wrap="off" placeholder={EXAMPLE}
              onChange={(e) => setText(e.target.value)} aria-label="Text tab" />
            {warnings.length > 0 && (
              <ul className="import-warnings">
                {warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            )}
            {built && 'error' in built && <div className="error">Could not build the song: {built.error}</div>}
          </section>

          <section className="tab-import-preview">
            {ok && (
              <div className="row">
                <button onClick={() => api?.playPause()} disabled={!api}>▶❚❚ Play</button>
                <span className="muted small">Check the notes against the text. After saving, open the song and press ✎ Edit to fix the rhythm.</span>
              </div>
            )}
            {previewGp
              ? <TabViewer key={ok!.tex} data={previewGp} onApi={setApi} />
              : <div className="empty">The tab appears here as you paste it.</div>}
          </section>
        </div>
      </div>
    </div>
  )
}
