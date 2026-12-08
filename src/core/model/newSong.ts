import * as alphaTab from '@coderline/alphatab'

export type Instrument = 'guitar' | 'bass'

export interface NewTrackSpec {
  name: string
  instrument: Instrument
  /** Tuning high string first, e.g. ['E4','B3','G3','D3','A2','E2'] */
  tuning: string[]
}

export const TUNINGS: Record<string, { instrument: Instrument; notes: string[] }> = {
  'Guitar Standard (E)': { instrument: 'guitar', notes: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] },
  'Guitar Drop D': { instrument: 'guitar', notes: ['E4', 'B3', 'G3', 'D3', 'A2', 'D2'] },
  'Guitar Eb Standard': { instrument: 'guitar', notes: ['Eb4', 'Bb3', 'Gb3', 'Db3', 'Ab2', 'Eb2'] },
  'Guitar D Standard (D G C F A D)': { instrument: 'guitar', notes: ['D4', 'A3', 'F3', 'C3', 'G2', 'D2'] },
  'Guitar 7-String (B)': { instrument: 'guitar', notes: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2', 'B1'] },
  'Bass 4 Standard (E)': { instrument: 'bass', notes: ['G2', 'D2', 'A1', 'E1'] },
  'Bass 4 Drop D': { instrument: 'bass', notes: ['G2', 'D2', 'A1', 'D1'] },
  'Bass 4 D Standard (D G C F)': { instrument: 'bass', notes: ['F2', 'C2', 'G1', 'D1'] },
  'Bass 5 (B)': { instrument: 'bass', notes: ['G2', 'D2', 'A1', 'E1', 'B0'] },
  'Bass 6 (B-C)': { instrument: 'bass', notes: ['C3', 'G2', 'D2', 'A1', 'E1', 'B0'] },
}

/** GM program numbers: 27 = Electric Guitar (clean), 33 = Electric Bass (finger) */
const PROGRAM: Record<Instrument, number> = { guitar: 27, bass: 33 }

const BS = String.fromCharCode(92) // backslash, kept explicit for alphaTex metadata tags

function texQuote(s: string): string {
  return '"' + s.split(BS).join(BS + BS).split('"').join(BS + '"') + '"'
}

/** Builds an alphaTex document for an empty song with the given tracks. */
export function newSongTex(title: string, tempo: number, tracks: NewTrackSpec[], bars = 4): string {
  const lines: string[] = [`${BS}title ${texQuote(title)}`, `${BS}tempo ${tempo}`, '.']
  for (const t of tracks) {
    lines.push(`${BS}track ${texQuote(t.name)}`)
    lines.push(`${BS}staff {tabs}`)
    lines.push(`${BS}tuning ${t.tuning.join(' ')}`)
    lines.push(`${BS}instrument ${PROGRAM[t.instrument]}`)
    if (t.instrument === 'bass') lines.push(`${BS}clef F4`)
    lines.push(Array.from({ length: bars }, () => 'r.1').join(' | '))
  }
  return lines.join('\n')
}

export function createSong(title: string, tempo: number, tracks: NewTrackSpec[], bars = 4): alphaTab.model.Score {
  const settings = new alphaTab.Settings()
  const importer = new alphaTab.importer.AlphaTexImporter()
  importer.initFromString(newSongTex(title, tempo, tracks, bars), settings)
  return importer.readScore()
}
