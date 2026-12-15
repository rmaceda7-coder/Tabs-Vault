import { useMemo, useState } from 'react'
import { ask } from '../components/Dialogs'
import { useApp } from './store'
import { deleteBand, getStorageLocation, newId, saveBand } from '../db/repo'
import { exportVault, importVaultFile } from './backupActions'
import { BACKUP_EXTENSION, looksLikeBackup } from '../core/io/backup'
import { pickFiles, type PickedFile } from '../platform/files'
import { IMPORT_EXTENSIONS } from '../core/io/gp'
import { addScoreToLibrary, importFileToLibrary } from '../core/io/library'
import { createSong, type NewTrackSpec } from '../core/model/newSong'
import { getTunings } from '../core/model/tunings'
import { createDemoSong } from '../core/model/demo'
import { looksLikeTextTab } from '../import/asciiTab'
import { IMAGE_EXTENSIONS, imageKind } from '../import/imageType'

type BandFilter = 'all' | 'none' | string
type InstrumentFilter = 'all' | 'guitar' | 'bass'

export function Library() {
  const { bands, songs, refresh, go } = useApp()
  const [bandFilter, setBandFilter] = useState<BandFilter>('all')
  const [instrument, setInstrument] = useState<InstrumentFilter>('all')
  const [query, setQuery] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const currentBandId = bandFilter === 'all' || bandFilter === 'none' ? null : bandFilter
  const bandName = (id: string | null) => bands.find((b) => b.id === id)?.name ?? 'No band'

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return songs.filter((s) => {
      if (bandFilter === 'none' && s.bandId) return false
      if (bandFilter !== 'all' && bandFilter !== 'none' && s.bandId !== bandFilter) return false
      if (instrument !== 'all' && !s.tracks.some((t) => t.instrument === instrument)) return false
      if (!q) return true
      return [s.title, s.artist, bandName(s.bandId), ...s.tags].some((x) => x.toLowerCase().includes(q))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songs, bands, bandFilter, instrument, query])

  async function addBand() {
    const name = (await ask.prompt('Band name', '', 'Add band'))?.trim()
    if (!name) return
    const band = { id: newId(), name }
    await saveBand(band)
    await refresh()
    setBandFilter(band.id)
  }

  async function removeBand(id: string) {
    if (!(await ask.confirm(`Delete band "${bandName(id)}"? Its songs are kept under "No band".`, { okLabel: 'Delete', danger: true }))) return
    await deleteBand(id)
    setBandFilter('all')
    await refresh()
  }

  async function importFiles() {
    let files
    try {
      files = await pickFiles({ multiple: true, filterName: 'Tabs, photos and backups', extensions: [...IMPORT_EXTENSIONS.map((e) => e.slice(1)), BACKUP_EXTENSION, 'txt', ...IMAGE_EXTENSIONS] })
    } catch (e) {
      setError(`Could not open the file: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    if (!files.length) return
    setError(null)
    const failed: string[] = []
    let lastId: string | null = null
    let changed = false
    // Photos and text tabs open in the review screen (photos are read by Claude, text has no
    // rhythm to import blindly). One at a time; Guitar Pro files and backups import directly.
    const isPhoto = (f: PickedFile) => imageKind(f.bytes) !== null || /\.(jpe?g|jfif|png|webp|gif|bmp|avif|heic|heif)$/i.test(f.name)
    const isText = (f: PickedFile) => !isPhoto(f) && (/\.txt$/i.test(f.name) || looksLikeTextTab(f.bytes))
    const review = files.find((f) => isPhoto(f) || isText(f))
    const direct = files.filter((f) => !isPhoto(f) && !isText(f))
    const skipped = files.filter((f) => f !== review && (isPhoto(f) || isText(f))).length
    files = direct
    for (const f of files) {
      if (looksLikeBackup(f.bytes)) {
        changed = (await importVaultFile(f.bytes)) || changed
        continue
      }
      try {
        lastId = await importFileToLibrary(f.name, f.bytes, currentBandId)
      } catch (e) {
        console.error(e)
        failed.push(f.name)
      }
    }
    if (lastId || changed) await refresh()
    if (failed.length) setError(`Could not read: ${failed.join(', ')}`)
    if (review) {
      if (skipped) await ask.alert(`Photos and text tabs are reviewed one at a time. Opening the first one; import the other ${skipped} afterwards.`)
      go(isPhoto(review)
        ? { name: 'textTab', image: review.bytes, fileName: review.name }
        : { name: 'textTab', text: new TextDecoder().decode(review.bytes), fileName: review.name })
      return
    }
    if (!failed.length && files.length === 1 && lastId) go({ name: 'song', id: lastId })
  }

  async function backupMenu() {
    const band = bands.find((b) => b.id === currentBandId)
    const choice = await ask.choose(`Songs are stored in:
${getStorageLocation()}`, [
      { value: 'all', label: 'Back up everything', hint: `Save all ${songs.length} songs and bands to one .${BACKUP_EXTENSION} file` },
      ...(band ? [{ value: 'band', label: `Export "${band.name}"`, hint: 'Only this band, e.g. to share with your bandmates' }] : []),
      { value: 'restore', label: 'Restore / import a backup', hint: `Open a .${BACKUP_EXTENSION} file` },
    ])
    if (choice === 'all') await exportVault()
    else if (choice === 'band') await exportVault(currentBandId)
    else if (choice === 'restore') await importFiles()
  }

  return (
    <div className="library">
      <aside className="sidebar">
        <h2>Bands</h2>
        <button className={bandFilter === 'all' ? 'nav active' : 'nav'} onClick={() => setBandFilter('all')}>
          All songs <span className="count">{songs.length}</span>
        </button>
        {bands.map((b) => (
          <div key={b.id} className="nav-row">
            <button className={bandFilter === b.id ? 'nav active' : 'nav'} onClick={() => setBandFilter(b.id)}>
              {b.name} <span className="count">{songs.filter((s) => s.bandId === b.id).length}</span>
            </button>
            <button className="icon" title="Delete band" onClick={() => removeBand(b.id)}>×</button>
          </div>
        ))}
        <button className={bandFilter === 'none' ? 'nav active' : 'nav'} onClick={() => setBandFilter('none')}>
          No band <span className="count">{songs.filter((s) => !s.bandId).length}</span>
        </button>
        <button className="ghost" onClick={addBand}>+ Add band</button>
      </aside>

      <main className="songs">
        <div className="toolbar">
          <input className="search" placeholder="Search title, band, tag…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select value={instrument} onChange={(e) => setInstrument(e.target.value as InstrumentFilter)}>
            <option value="all">All instruments</option>
            <option value="guitar">Guitar</option>
            <option value="bass">Bass</option>
          </select>
          <button className="primary" onClick={() => setShowNew(true)}>+ New song</button>
          <button onClick={importFiles}>Import file</button>
          <button onClick={() => go({ name: 'audio' })}>🎙 Audio → tab</button>
          <button onClick={() => go({ name: 'textTab' })} title="Read a photo of a tab, or paste / open a text tab">📷 Photo / text tab</button>
          <button onClick={backupMenu}>Backup</button>
        </div>
        {error && <div className="error">{error}</div>}

        {visible.length === 0 ? (
          <div className="empty">
            {songs.length === 0
              ? <>
                  <p>Your vault is empty. Create a new song or import a Guitar Pro / MusicXML file.</p>
                  <button onClick={async () => { const id = await addScoreToLibrary(createDemoSong(), null, { tags: ['demo'] }); await refresh(); go({ name: 'song', id }) }}>
                    Add a demo song to try playback
                  </button>
                </>
              : <>No songs match the current filter.</>}
          </div>
        ) : (
          <ul className="song-list">
            {visible.map((s) => (
              <li key={s.id} onClick={() => go({ name: 'song', id: s.id })}>
                <div className="song-title">{s.title}</div>
                <div className="song-sub">
                  {bandName(s.bandId)} · {s.tempo} bpm
                  {s.tags.map((t) => <span key={t} className="tag">{t}</span>)}
                </div>
                <div className="song-tracks">
                  {s.tracks.map((t, i) => (
                    <span key={i} className={`chip ${t.instrument}`}>{t.name || t.instrument} · {t.strings}str</span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>

      {showNew && (
        <NewSongDialog
          defaultBandId={currentBandId}
          onClose={() => setShowNew(false)}
          onCreated={async (id) => { setShowNew(false); await refresh(); go({ name: 'song', id }) }}
        />
      )}
    </div>
  )
}

function NewSongDialog(props: { defaultBandId: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const { bands } = useApp()
  const [title, setTitle] = useState('')
  const [bandId, setBandId] = useState<string>(props.defaultBandId ?? '')
  const [tempo, setTempo] = useState(120)
  const [bars, setBars] = useState(8)
  const [tracks, setTracks] = useState<{ name: string; tuning: string }[]>([
    { name: 'Guitar', tuning: 'Guitar Standard (E)' },
    { name: 'Bass', tuning: 'Bass 4 Standard (E)' },
  ])

  async function create() {
    const all = getTunings()
    const specs: NewTrackSpec[] = tracks.map((t) => ({
      name: t.name || all[t.tuning].instrument,
      instrument: all[t.tuning].instrument,
      tuning: all[t.tuning].notes,
    }))
    const score = createSong(title.trim() || 'Untitled', tempo, specs, bars)
    props.onCreated(await addScoreToLibrary(score, bandId || null))
  }

  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>New song</h2>
        <label>Title<input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Untitled" /></label>
        <label>Band
          <select value={bandId} onChange={(e) => setBandId(e.target.value)}>
            <option value="">No band</option>
            {bands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <div className="row">
          <label>Tempo (bpm)<input type="number" min={20} max={400} value={tempo} onChange={(e) => setTempo(+e.target.value || 120)} /></label>
          <label>Bars<input type="number" min={1} max={500} value={bars} onChange={(e) => setBars(+e.target.value || 1)} /></label>
        </div>
        <h3>Tracks</h3>
        {tracks.map((t, i) => (
          <div className="row" key={i}>
            <input value={t.name} onChange={(e) => setTracks(tracks.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
            <select value={t.tuning} onChange={(e) => setTracks(tracks.map((x, j) => j === i ? { ...x, tuning: e.target.value } : x))}>
              {Object.keys(getTunings()).map((k) => <option key={k}>{k}</option>)}
            </select>
            <button className="icon" disabled={tracks.length === 1} onClick={() => setTracks(tracks.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button className="ghost" onClick={() => setTracks([...tracks, { name: 'Guitar 2', tuning: 'Guitar Standard (E)' }])}>+ Add track</button>
        <div className="actions">
          <button onClick={props.onClose}>Cancel</button>
          <button className="primary" onClick={create}>Create</button>
        </div>
      </div>
    </div>
  )
}
