/**
 * Photo → tab: what Claude is asked, and how its answer becomes the text the Text tab screen
 * parses. Claude writes the tab as text in the dialect `asciiTab.ts` reads, so the review
 * shows the photo next to editable text, and every parser improvement helps photos too.
 */

export interface PhotoChord {
  name: string
  /** one character per string, lowest string first: "x32010"; "x" = not played */
  frets: string
  /** same order; "0" or "x" where no finger */
  fingers: string
}

export interface PhotoReading {
  /** false when the photo shows no tab */
  readable: boolean
  title: string
  artist: string
  /** 0 = not written */
  tempo: number
  /** "4/4", or "" when not written */
  timeSignature: string
  instrument: 'bass' | 'guitar' | 'unknown'
  tabText: string
  chords: PhotoChord[]
  /** other writing on the sheet (lyrics, comments, "x4 then chorus"…) */
  notes: string[]
  /** places Claude could not read with confidence */
  uncertain: string[]
}

export const PHOTO_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['readable', 'title', 'artist', 'tempo', 'timeSignature', 'instrument', 'tabText', 'chords', 'notes', 'uncertain'],
  properties: {
    readable: { type: 'boolean' },
    title: { type: 'string' },
    artist: { type: 'string' },
    tempo: { type: 'integer' },
    timeSignature: { type: 'string' },
    instrument: { type: 'string', enum: ['bass', 'guitar', 'unknown'] },
    tabText: { type: 'string' },
    chords: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'frets', 'fingers'],
        properties: { name: { type: 'string' }, frets: { type: 'string' }, fingers: { type: 'string' } },
      },
    },
    notes: { type: 'array', items: { type: 'string' } },
    uncertain: { type: 'array', items: { type: 'string' } },
  },
} as const

export const PHOTO_SYSTEM = `You transcribe photos of guitar and bass tablature (handwritten or printed) into plain-text tab for a musician's practice app. The musician will compare your text with the photo and correct it, then a parser turns it into a playable song. Copy what is written, faithfully: do not correct, complete, simplify or "improve" the music, and never invent notes.

Write tabText in exactly this format:
- One block of lines per system (a group of string lines on the page), in page order. Separate blocks with one empty line.
- One line per string, in the same order as the page: the top line is the highest string. Start each line with the string name written on the page (for example F, C, G, D or e, B, G, D, A, E), then "|". If the page shows no names, use the standard names for the instrument and string count.
- After the "|", write the frets with "-" between them. Notes played at the same time (chords) must start in the same column on every line, so pad with "-" to keep columns aligned. Leave at least two "-" between consecutive notes. Two-digit frets are written as both digits (10, 12).
- Put "|" bar lines only where the page shows bar lines, at the same column on every line of the system. Every line of a system ends at the same column.
- Section names written above a part (Intro, Verse, RIFF 1, "x2") go on their own line just above that block, for example: RIFF 1 x2
- Repeat marks: a single note repeated is written right after the fret as 1(x6). A whole line or system repeated is written at the end of the first string line after three spaces, for example: X4
- Techniques, written straight after the fret they belong to: h hammer-on (5h7), p pull-off (7p5), / or \\ slide (5/7), b bend (7b9), ~ vibrato (7~~), x dead note, (5) ghost note, <12> harmonic. A palm-mute marking goes on its own line above the block as PM followed by dashes over the muted notes.
- If the page has rhythm notation (stems, flags, note values), do not try to put it in the tab; mention it in notes.
- If a fret is hard to read, write your best reading and describe the spot in uncertain (system, string, position, what you read, what else it could be).

Other fields:
- readable: false if the photo shows no tablature (then leave tabText empty and explain in notes).
- title, artist: as written on the page, else "".
- tempo: the BPM if written, else 0. timeSignature: like "4/4" if written, else "".
- instrument: from the number of strings and the names (4 or 5 strings: usually bass).
- chords: chord box diagrams on the page. frets and fingers have one character per string, lowest string first, "x" for a string not played, "0" for open.
- notes: any other text on the page (lyrics, instructions like "x4 then chorus", tuning notes), one item each.`

/** The player's usual setup, as a hint for unlabelled strings. */
export function photoContext(tuning: string | null): string {
  const setup = tuning ? `The player's usual setup is ${tuning}. ` : ''
  return `${setup}Transcribe the tablature in this photo.`
}

/** Checks Claude's JSON answer against the schema (structured outputs guarantee it, but a
 * truncated or unexpected answer must not crash the screen). */
export function parsePhotoReading(json: string): PhotoReading {
  const v = JSON.parse(json) as Partial<PhotoReading>
  const str = (x: unknown) => (typeof x === 'string' ? x : '')
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : [])
  return {
    readable: v.readable !== false,
    title: str(v.title).trim(),
    artist: str(v.artist).trim(),
    tempo: typeof v.tempo === 'number' && v.tempo >= 30 && v.tempo <= 300 ? Math.round(v.tempo) : 0,
    timeSignature: /^\d{1,2}\/(2|4|8)$/.test(str(v.timeSignature).trim()) ? str(v.timeSignature).trim() : '',
    instrument: v.instrument === 'bass' || v.instrument === 'guitar' ? v.instrument : 'unknown',
    tabText: str(v.tabText).replace(/\r\n?/g, '\n'),
    chords: Array.isArray(v.chords)
      ? v.chords.filter((c) => c && typeof c.name === 'string').map((c) => ({ name: c.name, frets: str(c.frets), fingers: str(c.fingers) }))
      : [],
    notes: list(v.notes),
    uncertain: list(v.uncertain),
  }
}

/** Lines for the song's notes: chord boxes and the other writing on the sheet. */
export function readingNotes(r: PhotoReading): string[] {
  const out: string[] = []
  if (r.chords.length) out.push('Chords: ' + r.chords.map((c) => `${c.name} ${c.frets}${/[1-4]/.test(c.fingers) ? ` (fingers ${c.fingers})` : ''}`).join(', '))
  out.push(...r.notes)
  return out
}
