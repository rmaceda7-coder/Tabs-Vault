import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ask } from '../components/Dialogs'
import * as alphaTab from '@coderline/alphatab'
import { useApp } from './store'
import { deleteSong, getSong, getVersion, listVersions, saveSong, type SongMeta } from '../db/repo'
import { TabViewer } from '../components/TabViewer'
import { safeFileName, saveBytes } from '../platform/files'
import { exportGp7, loadScore, summarize } from '../core/io/gp'
import { EditorSession } from '../editor/EditorSession'

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function SongView({ id }: { id: string }) {
  const { go, refresh, bands } = useApp()
  const [song, setSong] = useState<{ meta: SongMeta; gp: Uint8Array } | null>(null)
  const [missing, setMissing] = useState(false)
  const [api, setApi] = useState<alphaTab.AlphaTabApi | null>(null)
  const [score, setScore] = useState<alphaTab.model.Score | null>(null)
  const [ready, setReady] = useState(false)
  const [loadPct, setLoadPct] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState({ cur: 0, end: 0 })
  // `speed` is applied to the player; `speedDraft` follows the slider while dragging.
  // Changing the player speed re-seeks the synth, so doing it on every step mutes the audio.
  const [speed, setSpeed] = useState(100)
  const [speedDraft, setSpeedDraft] = useState(100)
  const commitSpeed = () => setSpeed(speedDraft)
  const [loop, setLoop] = useState(false)
  const [hasRange, setHasRange] = useState(false)
  const [volume, setVolume] = useState(() => Number(localStorage.getItem('tv.volume') ?? 80))
  const [metronome, setMetronome] = useState(false)
  const [countIn, setCountIn] = useState(false)
  const [track, setTrack] = useState(0)
  const [muted, setMuted] = useState<Set<number>>(new Set())
  const [solo, setSolo] = useState<Set<number>>(new Set())
  const [notation, setNotation] = useState(false)
  const [horizontal, setHorizontal] = useState(false)
  const [editing, setEditing] = useState(false)
  // Tab editor (Step 4): while on, the viewer shows the editor's score and saves go to `latest`;
  // the viewer reloads from storage when editing ends.
  const [editMode, setEditMode] = useState(false)
  const [overlay, setOverlay] = useState<ReactNode>(null)
  const editingRef = useRef(false)
  const latest = useRef<{ meta: SongMeta; gp: Uint8Array } | null>(null)

  useEffect(() => {
    getSong(id).then((s) => (s ? setSong(s) : setMissing(true)))
  }, [id])

  // Wire alphaTab events whenever a new API instance is created.
  useEffect(() => {
    if (!api) return
    setReady(false)
    setPlaying(false)
    const offs = [
      api.scoreLoaded.on((s) => {
        setScore(s)
        for (const t of s.tracks) for (const st of t.staves) { st.showTablature = true; st.showStandardNotation = notation }
      }),
      api.soundFontLoad.on((e) => setLoadPct(Math.round((e.loaded / Math.max(1, e.total)) * 100))),
      api.playerReady.on(() => setReady(true)),
      api.playerStateChanged.on((e) => setPlaying(e.state === alphaTab.synth.PlayerState.Playing)),
      api.playerPositionChanged.on((e) => setPos({ cur: e.currentTime, end: e.endTime })),
      api.playbackRangeChanged.on((e) => setHasRange(!!e.playbackRange)),
    ]
    return () => offs.forEach((off) => off())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api])

  // Practice settings -> player
  useEffect(() => { if (api) api.playbackSpeed = speed / 100 }, [api, speed])
  useEffect(() => { if (api) api.isLooping = loop }, [api, loop])
  useEffect(() => {
    localStorage.setItem('tv.volume', String(volume))
    if (api) api.masterVolume = volume / 100
  }, [api, volume])
  useEffect(() => { if (api) api.metronomeVolume = metronome ? 1 : 0 }, [api, metronome])
  useEffect(() => { if (api) api.countInVolume = countIn ? 1 : 0 }, [api, countIn])

  // Space = play/pause
  const playPause = useCallback(() => { if (api && ready) api.playPause() }, [api, ready])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) {
        e.preventDefault()
        playPause()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [playPause])

  if (missing) return <div className="empty">Song not found. <button onClick={() => go({ name: 'library' })}>Back</button></div>
  if (!song) return <div className="empty">Loading…</div>

  const tracks = score?.tracks ?? []

  async function saveEdited(edited: alphaTab.model.Score, first: boolean) {
    const base = latest.current?.meta ?? song!.meta
    const gp = exportGp7(edited)
    const sum = summarize(edited)
    const meta: SongMeta = { ...base, tempo: sum.tempo, tracks: sum.tracks, updatedAt: Date.now() }
    // the first save of a session keeps the song as it was before editing in its history
    await saveSong(meta, gp, { keepVersion: first })
    latest.current = { meta, gp }
    await refresh()
    if (!editingRef.current) setSong(latest.current)
  }

  function startEdit() {
    api?.stop()
    latest.current = null
    editingRef.current = true
    setEditMode(true)
  }

  function endEdit() {
    editingRef.current = false
    setEditMode(false)
    setOverlay(null)
    if (latest.current) setSong(latest.current)
  }

  function showTrack(i: number) {
    if (!api || !score) return
    setTrack(i)
    api.renderTracks([score.tracks[i]])
  }

  function toggleSet(set: Set<number>, i: number) {
    const next = new Set(set)
    if (next.has(i)) next.delete(i)
    else next.add(i)
    return next
  }

  function toggleMute(i: number) {
    if (!api || !score) return
    const next = toggleSet(muted, i)
    setMuted(next)
    api.changeTrackMute([score.tracks[i]], next.has(i))
  }

  function toggleSolo(i: number) {
    if (!api || !score) return
    const next = toggleSet(solo, i)
    setSolo(next)
    api.changeTrackSolo([score.tracks[i]], next.has(i))
  }

  function toggleNotation() {
    if (!api || !score) return
    const show = !notation
    setNotation(show)
    for (const t of score.tracks) for (const st of t.staves) st.showStandardNotation = show
    api.render()
  }

  function toggleLayout() {
    if (!api) return
    const h = !horizontal
    setHorizontal(h)
    api.settings.display.layoutMode = h ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page
    api.updateSettings()
    api.render()
  }

  function clearRange() {
    if (!api) return
    api.playbackRange = null
    api.clearPlaybackRangeHighlight()
    setHasRange(false)
  }

  async function showHistory() {
    if (!song) return
    const versions = await listVersions(song.meta.id)
    if (versions.length === 0) {
      await ask.alert('No earlier versions yet. A version is kept every time this song is changed.')
      return
    }
    const pick = await ask.choose('Restore an earlier version? The current version is kept in history too.',
      versions.map((v) => ({ value: String(v.stamp), label: new Date(v.stamp).toLocaleString() })))
    if (!pick) return
    const gp = await getVersion(song.meta.id, Number(pick))
    if (!gp) return
    const s = loadScore(gp)
    const summary = summarize(s)
    const meta = { ...song.meta, title: summary.title, tempo: summary.tempo, tracks: summary.tracks, updatedAt: Date.now() }
    await saveSong(meta, gp)
    setSong({ meta, gp })
    await refresh()
  }

  async function remove() {
    if (!song || !(await ask.confirm(`Delete "${song.meta.title}"? This cannot be undone.`, { okLabel: 'Delete', danger: true }))) return
    await deleteSong(song.meta.id)
    await refresh()
    go({ name: 'library' })
  }

  async function saveDetails(next: SongMeta) {
    if (!song) return
    let gp = song.gp
    if (next.title !== song.meta.title) {
      const s = loadScore(song.gp)
      s.title = next.title
      gp = exportGp7(s)
    }
    const meta = { ...next, updatedAt: Date.now() }
    await saveSong(meta, gp)
    setSong({ meta, gp })
    setEditing(false)
    await refresh()
  }

  const bandName = bands.find((b) => b.id === song.meta.bandId)?.name ?? 'No band'

  return (
    <div className="song-view">
      <header className="song-header">
        <button onClick={() => { api?.stop(); go({ name: 'library' }) }}>← Library</button>
        <div className="song-head-title">
          <h1>{song.meta.title}</h1>
          <span className="muted">{bandName}{song.meta.tags.length ? ' · ' + song.meta.tags.join(', ') : ''}</span>
        </div>
        {!editMode && <button className="primary" onClick={startEdit} disabled={!api} title="Edit notes and rhythm">✎ Edit</button>}
        <button onClick={() => setEditing(true)} disabled={editMode}>Details</button>
        <button onClick={showHistory} disabled={editMode}>History</button>
        <button onClick={() => saveBytes(song.gp, safeFileName(song.meta.title) + '.gp', [{ name: 'Guitar Pro', extensions: ['gp'] }]).catch((e) => ask.confirm('Export failed: ' + e))}>Export .gp</button>
        <button className="danger" onClick={remove} disabled={editMode}>Delete</button>
      </header>

      <div className="practice-bar">
        <button className="primary play" disabled={!ready} onClick={playPause} title="Play / pause (Space)">
          {!ready ? `Loading sound ${loadPct}%` : playing ? '❚❚ Pause' : '▶ Play'}
        </button>
        <button disabled={!ready} onClick={() => api?.stop()} title="Stop">■</button>
        <span className="time">{fmt(pos.cur)} / {fmt(pos.end)}</span>

        <label className="slider" title="Playback speed">
          <span className="slider-label">Speed <b>{speedDraft}%</b></span>
          <input type="range" min={25} max={150} step={5} value={speedDraft}
            onChange={(e) => setSpeedDraft(+e.target.value)}
            onPointerUp={commitSpeed} onKeyUp={commitSpeed} onBlur={commitSpeed} />
        </label>
        <label className="slider" title="Volume">
          <span className="slider-label">Volume <b>{volume}%</b></span>
          <input type="range" min={0} max={100} step={5} value={volume} onChange={(e) => setVolume(+e.target.value)} />
        </label>
        <button className={loop ? 'toggle on' : 'toggle'} onClick={() => setLoop(!loop)} title="Loop the selected bars (drag across the tab to select)">⟲ Loop</button>
        {hasRange && <button className="ghost" onClick={clearRange}>Clear selection</button>}
        <button className={metronome ? 'toggle on' : 'toggle'} onClick={() => setMetronome(!metronome)}>Metronome</button>
        <button className={countIn ? 'toggle on' : 'toggle'} onClick={() => setCountIn(!countIn)}>Count-in</button>
        <button className={notation ? 'toggle on' : 'toggle'} onClick={toggleNotation}>Notation</button>
        <button className={horizontal ? 'toggle on' : 'toggle'} onClick={toggleLayout}>{horizontal ? 'Horizontal' : 'Page'}</button>
      </div>

      {tracks.length > 0 && (
        <div className="track-bar">
          {tracks.map((t, i) => (
            <div key={i} className={i === track ? 'track active' : 'track'}>
              <button className="track-name" onClick={() => showTrack(i)}>{t.name || `Track ${i + 1}`}</button>
              <button className={solo.has(i) ? 'mini on' : 'mini'} title="Solo" onClick={() => toggleSolo(i)}>S</button>
              <button className={muted.has(i) ? 'mini on' : 'mini'} title="Mute" onClick={() => toggleMute(i)}>M</button>
            </div>
          ))}
          <span className="hint">Tip: drag across bars to select a loop section · click a note to start from there</span>
        </div>
      )}

      {editMode && api && (
        <EditorSession api={api} gp={song.gp} track={track} save={saveEdited} setOverlay={setOverlay} onExit={endEdit} onTrack={setTrack} />
      )}

      <TabViewer data={song.gp} onApi={setApi}>{editMode ? overlay : null}</TabViewer>

      {editing && <DetailsDialog meta={song.meta} onClose={() => setEditing(false)} onSave={saveDetails} />}
    </div>
  )
}

function DetailsDialog(props: { meta: SongMeta; onClose: () => void; onSave: (m: SongMeta) => void }) {
  const { bands } = useApp()
  const [m, setM] = useState(props.meta)
  const [tags, setTags] = useState(props.meta.tags.join(', '))
  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Song details</h2>
        <label>Title<input value={m.title} onChange={(e) => setM({ ...m, title: e.target.value })} /></label>
        <label>Band
          <select value={m.bandId ?? ''} onChange={(e) => setM({ ...m, bandId: e.target.value || null })}>
            <option value="">No band</option>
            {bands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <label>Tags (comma separated)<input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="riff, verse, drop D" /></label>
        <label>Notes<textarea rows={4} value={m.notes} onChange={(e) => setM({ ...m, notes: e.target.value })} /></label>
        <div className="actions">
          <button onClick={props.onClose}>Cancel</button>
          <button className="primary" onClick={() => props.onSave({
            ...m,
            title: m.title.trim() || 'Untitled',
            tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
          })}>Save</button>
        </div>
      </div>
    </div>
  )
}
