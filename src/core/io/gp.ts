import * as alphaTab from '@coderline/alphatab'

export const IMPORT_EXTENSIONS = ['.gp', '.gp3', '.gp4', '.gp5', '.gpx', '.musicxml', '.xml', '.mxl', '.capx']

/** Loads any supported format (Guitar Pro 3-8, MusicXML, Capella) from raw bytes. */
export function loadScore(bytes: Uint8Array): alphaTab.model.Score {
  return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings())
}

/** Serializes a score to Guitar Pro 7 (.gp) bytes; this is also the storage format. */
export function exportGp7(score: alphaTab.model.Score): Uint8Array {
  return new alphaTab.exporter.Gp7Exporter().export(score, new alphaTab.Settings())
}

export interface ScoreSummary {
  title: string
  artist: string
  tempo: number
  tracks: { name: string; instrument: 'guitar' | 'bass' | 'other'; strings: number; tuning: string[] }[]
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export function midiToName(v: number): string {
  return NOTE_NAMES[v % 12] + (Math.floor(v / 12) - 1)
}

export function summarize(score: alphaTab.model.Score): ScoreSummary {
  return {
    title: score.title || 'Untitled',
    artist: score.artist || '',
    tempo: score.tempo,
    tracks: score.tracks.map((t) => {
      const staff = t.staves[0]
      const tuning = staff?.stringTuning?.tunings ?? []
      const program = t.playbackInfo.program
      const instrument = program >= 32 && program <= 39 ? 'bass' : program >= 24 && program <= 31 ? 'guitar' : tuning.length > 0 && tuning.length <= 6 && Math.max(...tuning) < 50 ? 'bass' : tuning.length ? 'guitar' : 'other'
      return { name: t.name, instrument, strings: tuning.length, tuning: tuning.map(midiToName) }
    }),
  }
}
