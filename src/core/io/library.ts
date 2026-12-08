import type * as alphaTab from '@coderline/alphatab'
import { newId, saveSong, type SongMeta } from '../../db/repo'
import { exportGp7, loadScore, summarize } from './gp'

/** Saves a score as a new library song. Returns the new song id. */
export async function addScoreToLibrary(
  score: alphaTab.model.Score,
  bandId: string | null,
  extra: Partial<Pick<SongMeta, 'tags' | 'notes'>> = {},
): Promise<string> {
  const s = summarize(score)
  const now = Date.now()
  const meta: SongMeta = {
    id: newId(),
    bandId,
    title: s.title,
    artist: s.artist,
    tempo: s.tempo,
    tags: extra.tags ?? [],
    notes: extra.notes ?? '',
    tracks: s.tracks,
    createdAt: now,
    updatedAt: now,
  }
  await saveSong(meta, exportGp7(score))
  return meta.id
}

/** Imports a Guitar Pro / MusicXML file picked by the user. */
export async function importFileToLibrary(name: string, bytes: Uint8Array, bandId: string | null): Promise<string> {
  const score = loadScore(bytes)
  if (!score.title) score.title = name.replace(/\.[^.]+$/, '')
  return addScoreToLibrary(score, bandId)
}
