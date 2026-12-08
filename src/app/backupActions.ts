import { ask } from '../components/Dialogs'
import { BACKUP_EXTENSION, BackupError, countDuplicates, createBackup, importBackup, readBackup, type DuplicateStrategy } from '../core/io/backup'
import * as repo from '../db/repo'
import type { StoredSong } from '../db/types'
import { safeFileName, saveBytes } from '../platform/files'

const today = () => new Date().toISOString().slice(0, 10)

/** Exports the whole vault (bandId undefined) or one band's songs as a .tabsvault file. */
export async function exportVault(bandId?: string | null): Promise<void> {
  const bands = await repo.listBands()
  const metas = (await repo.listSongs()).filter((s) => bandId === undefined || s.bandId === bandId)
  if (metas.length === 0) {
    await ask.alert('There are no songs to export here yet.')
    return
  }
  const songs: StoredSong[] = []
  for (const m of metas) {
    const s = await repo.getSong(m.id)
    if (s) songs.push(s)
  }
  const full = bandId === undefined
  const name = full ? `TabsVault backup ${today()}` : `${bands.find((b) => b.id === bandId)?.name ?? 'No band'} ${today()}`
  try {
    const saved = await saveBytes(createBackup(bands, songs, full), `${safeFileName(name)}.${BACKUP_EXTENSION}`, [
      { name: 'TabsVault backup', extensions: [BACKUP_EXTENSION] },
    ])
    if (saved) await ask.alert(`Exported ${songs.length} song${songs.length === 1 ? '' : 's'}.`)
  } catch (e) {
    console.error(e)
    await ask.alert(`Export failed: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** Restores / imports a .tabsvault file into the library. Returns true if anything changed. */
export async function importVaultFile(bytes: Uint8Array): Promise<boolean> {
  let contents
  try {
    contents = readBackup(bytes)
  } catch (e) {
    await ask.alert(e instanceof BackupError ? e.message : 'Could not read this file.')
    return false
  }
  if (contents.songs.length === 0) {
    await ask.alert('This backup contains no songs.')
    return false
  }

  let strategy: DuplicateStrategy = 'skip'
  const dupes = await countDuplicates(contents, repo)
  if (dupes > 0) {
    const choice = await ask.choose<DuplicateStrategy>(
      `${contents.songs.length} song(s) in this file. ${dupes} already exist in your library. What should happen to those?`,
      [
        { value: 'skip', label: 'Keep mine', hint: 'Only add songs I do not have yet' },
        { value: 'replace', label: 'Replace mine', hint: 'Overwrite with the version from the file (the old one is kept in history)' },
        { value: 'keepBoth', label: 'Keep both', hint: 'Add the file versions as copies marked "(imported)"' },
      ],
    )
    if (!choice) return false
    strategy = choice
  }

  try {
    const r = await importBackup(contents, repo, strategy, repo.newId)
    const parts = [`${r.added} added`]
    if (r.replaced) parts.push(`${r.replaced} replaced`)
    if (r.skipped) parts.push(`${r.skipped} skipped`)
    if (r.bandsAdded) parts.push(`${r.bandsAdded} new band${r.bandsAdded === 1 ? '' : 's'}`)
    await ask.alert(`Import finished: ${parts.join(', ')}.`)
    return r.added + r.replaced + r.bandsAdded > 0
  } catch (e) {
    console.error(e)
    await ask.alert(`Import failed: ${e instanceof Error ? e.message : String(e)}`)
    return true
  }
}
