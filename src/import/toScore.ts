import * as alphaTab from '@coderline/alphatab'
import type { Instrument } from '../core/model/newSong'
import type { NoteValue, TabBeat, TabNote, TabSong, Technique } from './tabSong'

/**
 * TabSong → alphaTex → alphaTab Score.
 *
 * Rhythm:
 * - beats with a length keep it
 * - a measured bar (bar lines in the text) without lengths gets the longest value that fits
 *   all its notes, and rests fill the rest of the bar
 * - an unmeasured run gets `defaultValue` per note, is split into bars, and its last bar is
 *   filled with rests (so each repeated part starts on a new bar)
 */

export interface ScoreOptions {
  title: string
  tempo: number
  timeSignature: [number, 2 | 4 | 8]
  /** note length for notes without one in unmeasured runs */
  defaultValue: NoteValue
  /** per track (missing: taken from the TabSong, then a default for the string count) */
  tracks?: { name?: string; tuning?: string[]; instrument?: Instrument }[]
}

export interface ScoreResult {
  tex: string
  bars: number
  notes: number
  warnings: string[]
}

const BS = String.fromCharCode(92)
const quote = (s: string) => '"' + s.split(BS).join(BS + BS).split('"').join(BS + '"') + '"'
const WHOLE = 3840
const VALUES: NoteValue[] = [1, 2, 4, 8, 16, 32]
const PROGRAM: Record<Instrument, number> = { guitar: 27, bass: 33 }

const ticksOf = (b: { duration?: NoteValue; dotted?: boolean; triplet?: boolean }, fallback: NoteValue) => {
  let t = WHOLE / (b.duration ?? fallback)
  if (b.dotted) t *= 1.5
  if (b.triplet) t = (t * 2) / 3
  return t
}

const EFFECT: Record<Technique, string> = {
  hammer: 'h', slide: 'sl', bend: 'b (0 4)', vibrato: 'v', dead: 'x', ghost: 'g', palmMute: 'pm', letRing: 'lr', harmonic: 'nh',
}

function noteTex(n: TabNote): string {
  const fx = (n.techniques ?? []).map((t) => EFFECT[t]).filter(Boolean)
  return `${n.fret}.${n.string}${fx.length ? `{${fx.join(' ')}}` : ''}`
}

function beatTex(b: TabBeat, value: NoteValue): string {
  const content = b.notes.length === 0 ? 'r' : b.notes.length === 1 ? noteTex(b.notes[0]) : `(${b.notes.map(noteTex).join(' ')})`
  const fx = [b.dotted ? 'd' : '', b.triplet ? 'tu 3' : ''].filter(Boolean)
  return `${content}.${value}${fx.length ? `{${fx.join(' ')}}` : ''}`
}

/** Rests for `ticks`, largest first. */
function restsTex(ticks: number): string[] {
  const out: string[] = []
  for (const v of VALUES) {
    while (ticks >= WHOLE / v - 0.001) {
      out.push(`r.${v}`)
      ticks -= WHOLE / v
    }
  }
  return out
}

/** Default tuning by string count, highest first. */
export function defaultTuning(strings: number): { notes: string[]; instrument: Instrument } {
  switch (strings) {
    case 4: return { notes: ['G2', 'D2', 'A1', 'E1'], instrument: 'bass' }
    case 5: return { notes: ['G2', 'D2', 'A1', 'E1', 'B0'], instrument: 'bass' }
    case 7: return { notes: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2', 'B1'], instrument: 'guitar' }
    default: return { notes: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2', 'B1', 'F#1'].slice(0, Math.max(1, strings)), instrument: 'guitar' }
  }
}

export function tabSongToTex(song: TabSong, opts: ScoreOptions): ScoreResult {
  const warnings: string[] = []
  const [num, den] = opts.timeSignature
  const barTicks = (num * WHOLE) / den
  let notes = 0

  const trackBars = song.tracks.map((track) => {
    const bars: string[] = []
    let current: string[] = []
    let used = 0
    let pendingSection: string | undefined

    const flush = () => {
      if (used < barTicks) current.push(...restsTex(barTicks - used))
      bars.push(current.join(' '))
      current = []
      used = 0
    }
    const startBar = () => {
      if (pendingSection) {
        current.push(`${BS}section ${quote(pendingSection)}`)
        pendingSection = undefined
      }
    }

    for (const bar of track.bars) {
      pendingSection = bar.section
      notes += bar.beats.reduce((n, b) => n + b.notes.length, 0)
      const valid = (n: TabNote) => n.string >= 1 && n.string <= track.strings && n.fret >= 0 && n.fret <= 30
      const beats = bar.beats.map((b) => ({ ...b, notes: b.notes.filter(valid) }))
      if (beats.some((b, i) => b.notes.length !== bar.beats[i].notes.length)) warnings.push('Some notes were outside the strings or frets and were left out.')

      if (bar.measured) {
        startBar()
        let value: NoteValue = 32
        const unset = beats.filter((b) => !b.duration)
        if (unset.length) {
          const fixed = beats.filter((b) => b.duration).reduce((t, b) => t + ticksOf(b, 4), 0)
          value = VALUES.find((v) => fixed + unset.length * (WHOLE / v) <= barTicks + 0.001) ?? 32
        }
        for (const b of beats) {
          current.push(beatTex(b, b.duration ?? value))
          used += ticksOf(b, value)
        }
        if (beats.length === 0) {
          current.push('r.1')
          used = barTicks
        }
        if (used > barTicks + 0.001) warnings.push(`Bar ${bars.length + 1} has more notes than fit; check it in the editor.`)
        flush()
        continue
      }

      // Unmeasured run: fill bars one after the other.
      for (const b of beats) {
        const t = ticksOf(b, opts.defaultValue)
        if (used > 0 && used + t > barTicks + 0.001) flush()
        if (used === 0) startBar()
        current.push(beatTex(b, b.duration ?? opts.defaultValue))
        used += t
        if (used >= barTicks - 0.001) flush()
      }
      if (used > 0) flush()
    }
    if (bars.length === 0) bars.push('r.1')
    return bars
  })

  const barCount = Math.max(1, ...trackBars.map((b) => b.length))
  const lines: string[] = [`${BS}title ${quote(opts.title || 'Untitled')}`, `${BS}tempo ${Math.round(opts.tempo)}`, '.']
  song.tracks.forEach((track, ti) => {
    const o = opts.tracks?.[ti] ?? {}
    const def = defaultTuning(track.strings)
    let tuning = o.tuning ?? track.tuning ?? def.notes
    if (tuning.length !== track.strings) {
      warnings.push(`The tuning has ${tuning.length} strings but the tab has ${track.strings}; a default tuning was used.`)
      tuning = def.notes
    }
    const instrument = o.instrument ?? def.instrument
    lines.push(`${BS}track ${quote(o.name ?? track.name ?? (instrument === 'bass' ? 'Bass' : 'Guitar'))}`)
    lines.push(`${BS}staff {tabs}`)
    lines.push(`${BS}tuning ${tuning.join(' ')}`)
    lines.push(`${BS}instrument ${PROGRAM[instrument]}`)
    if (instrument === 'bass') lines.push(`${BS}clef F4`)
    const bars = [...trackBars[ti]]
    while (bars.length < barCount) bars.push('r.1')
    bars[0] = `${BS}ts ${num} ${den} ` + bars[0]
    lines.push(bars.join(' |\n'))
  })
  return { tex: lines.join('\n'), bars: barCount, notes, warnings: [...new Set(warnings)] }
}

export function texToScore(tex: string): alphaTab.model.Score {
  const importer = new alphaTab.importer.AlphaTexImporter()
  importer.initFromString(tex, new alphaTab.Settings())
  return importer.readScore()
}

export function tabSongToScore(song: TabSong, opts: ScoreOptions): ScoreResult & { score: alphaTab.model.Score } {
  const r = tabSongToTex(song, opts)
  return { ...r, score: texToScore(r.tex) }
}
