import { TUNINGS } from '../core/model/newSong'
import { midiToNoteName, noteNameToMidi, type TuningPreset } from '../core/model/tunings'
import type { TabBar, TabBeat, TabNote, TabSong, Technique } from './tabSong'

/**
 * Reads a text (ASCII) tab into a TabSong. Pure, no I/O.
 *
 * Handles:
 * - standard tabs: `e|--3--5--|`, any number of strings, bar lines, several systems
 * - string names with or without `|` ("D|", "D ", "e"), or none
 * - blank lines between the strings of one system (two or more blank lines, a repeated string
 *   name, or a line of text end a system)
 * - chords (numbers in the same column), two-digit frets
 * - techniques: `h p` hammer-on/pull-off, `/ \ s` slide, `b` bend (`7b9r7`), `~ v` vibrato,
 *   `x` dead note, `(5)` ghost note, `<12>` harmonic, a `PM---` line above a system
 * - repeats: `1(x6)` / `1(6)` = that note six times; `X4` after a line = the line four times;
 *   a heading `RIFF 1 x2` above systems = a named section played twice. Repeats are written out.
 * - `5~~~~7` (tildes running straight into the next fret) is a slide; `7~~~` then dashes is vibrato.
 *
 * Text tabs carry no rhythm: notes come out without lengths and the converter gives them one.
 */

interface TabLine {
  label?: string
  /** column (in the original line) of each body character */
  bodyStart: number
  body: string
  /** "X4" written after the line */
  repeat?: number
}

interface RawNote {
  col: number
  end: number
  /** 1 = top line */
  string: number
  fret: number
  techniques: Technique[]
  repeat: number
}

interface System {
  lines: TabLine[]
  heading?: { name: string; repeat: number }
  palmMute: [number, number][]
}

const TAB_CHARS = /[-=0-9|hpbrsvxtHPBRSX/\\~()<>^.*:\s]/
const NOTE_LABEL = /^([A-Ga-g](?:#|b(?![-|]?\d))?)(-?\d)?/

/** "D|--3--" / "F  -----" / "--3--" → TabLine; null when the line is not a tab line. */
export function readTabLine(raw: string): TabLine | null {
  let line = raw.replace(/\t/g, ' ').replace(/\s+$/, '')
  let repeat: number | undefined
  // "------   X4", "--|x4", "---| x 2"
  const rep = /(?:\s|\|)\s*[xX]\s*(\d{1,2})$/.exec(line)
  if (rep) {
    repeat = Number(rep[1])
    line = line.slice(0, rep.index + (rep[0].startsWith('|') ? 1 : 0)).replace(/\s+$/, '')
  }
  const lead = line.length - line.trimStart().length
  let pos = lead
  let label: string | undefined
  const m = NOTE_LABEL.exec(line.slice(pos))
  // A label is a note name followed by a separator, never by a digit run straight away.
  if (m && /^[\s|:-]/.test(line.slice(pos + m[0].length))) {
    label = m[0]
    pos += m[0].length
  }
  while (pos < line.length && line[pos] === ' ') pos++
  if (line[pos] === '|' || line[pos] === ':') pos++
  if (line[pos] === '|') pos++ // "||"
  const body = line.slice(pos)
  if (body.length < 4) return null
  const dashes = (body.match(/[-=]/g) ?? []).length
  if (dashes < 3) return null
  let allowed = 0
  for (const c of body) if (TAB_CHARS.test(c)) allowed++
  if (allowed / body.length < 0.9) return null
  // Prose such as "--- end ---" has letters runs of 3+.
  if (/[a-wyzA-WYZ]{3,}/.test(body)) return null
  return { label, bodyStart: pos, body, repeat }
}

/** Notes of one line, with their columns in the original line. */
export function tokenizeLine(line: TabLine, string: number): { notes: RawNote[]; bars: number[] } {
  const notes: RawNote[] = []
  const bars: number[] = []
  const b = line.body
  const at = (i: number) => line.bodyStart + i
  const last = () => notes[notes.length - 1]
  const add = (n: RawNote, tech: Technique) => { if (!n.techniques.includes(tech)) n.techniques.push(tech) }
  let i = 0
  // Index after the last note's own characters, to tell "5h7" from "5--h7".
  let lastEnd = -1

  const readFrets = (start: number): { frets: { fret: number; from: number; to: number }[]; next: number } => {
    let j = start
    while (j < b.length && /\d/.test(b[j])) j++
    const run = b.slice(start, j)
    const frets: { fret: number; from: number; to: number }[] = []
    // "12" is one fret; "123" or "357" are several notes written without dashes.
    let k = 0
    while (k < run.length) {
      const two = run.slice(k, k + 2)
      const len = two.length === 2 && Number(two) <= 24 && two[0] !== '0' && run.length - k !== 3 ? 2 : 1
      frets.push({ fret: Number(run.slice(k, k + len)), from: start + k, to: start + k + len - 1 })
      k += len
    }
    return { frets, next: j }
  }

  while (i < b.length) {
    const c = b[i]
    if (/\d/.test(c)) {
      const { frets, next } = readFrets(i)
      for (const f of frets) notes.push({ col: at(f.from), end: at(f.to), string, fret: f.fret, techniques: [], repeat: 1 })
      i = next
      lastEnd = i
      // Modifiers written straight after the fret.
      for (;;) {
        const n = last()
        const ch = b[i]
        if (ch === undefined) break
        if (/[hHpP]/.test(ch)) { add(n, 'hammer'); i++; continue }
        if (ch === '/' || ch === '\\' || ch === 's' || ch === 'S') { add(n, 'slide'); i++; continue }
        if (ch === 'b' || ch === 'B') {
          add(n, 'bend')
          i++
          // bend target and release ("7b9r7"): not separate notes
          const t = /^\(?\d{1,2}\)?/.exec(b.slice(i))
          if (t) i += t[0].length
          const r = /^r\(?\d{0,2}\)?/.exec(b.slice(i))
          if (r) i += r[0].length
          continue
        }
        if (ch === '~' || ch === 'v') {
          let j = i
          while (b[j] === '~' || b[j] === 'v') j++
          // "6~~~~11": the tildes run into the next fret: a slide (as written in the creator's tabs)
          if (/\d/.test(b[j] ?? '')) add(n, 'slide')
          else add(n, 'vibrato')
          i = j
          continue
        }
        if (ch === '(') {
          // "1(x6)" / "1(6)": the note repeated
          const r = /^\(\s*[xX]?\s*(\d{1,2})\s*\)/.exec(b.slice(i))
          if (r) { n.repeat = Math.max(1, Number(r[1])); i += r[0].length; continue }
        }
        break
      }
      continue
    }
    if (c === '|') { bars.push(at(i)); i++; continue }
    if (c === '(') {
      const g = /^\((\d{1,2})\)/.exec(b.slice(i))
      if (g) {
        notes.push({ col: at(i + 1), end: at(i + g[1].length), string, fret: Number(g[1]), techniques: ['ghost'], repeat: 1 })
        i += g[0].length
        lastEnd = i
        continue
      }
    }
    if (c === '<') {
      const h = /^<(\d{1,2})>/.exec(b.slice(i))
      if (h) {
        notes.push({ col: at(i + 1), end: at(i + h[1].length), string, fret: Number(h[1]), techniques: ['harmonic'], repeat: 1 })
        i += h[0].length
        lastEnd = i
        continue
      }
    }
    if (c === 'x' || c === 'X') {
      notes.push({ col: at(i), end: at(i), string, fret: 0, techniques: ['dead'], repeat: 1 })
      i++
      lastEnd = i
      continue
    }
    // Techniques written between dashes: "5-h-7", "5--/--7", "7---~~~"
    const n = last()
    if (n && i > lastEnd - 1) {
      if (/[hHpP]/.test(c)) add(n, 'hammer')
      else if (c === '/' || c === '\\') add(n, 'slide')
      else if (c === '~') {
        let j = i
        while (b[j] === '~') j++
        if (/\d/.test(b[j] ?? '')) add(n, 'slide')
        else add(n, 'vibrato')
        i = j
        continue
      }
    }
    i++
  }
  return { notes, bars }
}

const HEADING = /^\s*\[?\s*(.*?)\s*\]?\s*[:\-,]?\s*(?:\(?\s*(?:[xX]\s*(\d{1,2})|(\d{1,2})\s*[xX])\s*\)?)?\s*:?\s*$/

/** "RIFF 1 x2" → { name: 'RIFF 1', repeat: 2 }; "Chorus:" → { name: 'Chorus', repeat: 1 } */
export function readHeading(text: string): { name: string; repeat: number } | null {
  const t = text.trim()
  if (!t || t.length > 40 || !/[A-Za-z]/.test(t)) return null
  const m = HEADING.exec(t)
  if (!m) return null
  const name = m[1].replace(/[[\]:]+$/g, '').trim()
  if (!name) return null
  return { name, repeat: Number(m[2] ?? m[3] ?? 1) || 1 }
}

/** "P.M.------|" style line → its column span. */
function readPalmMute(line: string): [number, number] | null {
  const m = /^(\s*)(P\.?\s?M\.?)([\s\-.|_]*)$/i.exec(line.replace(/\s+$/, ''))
  if (!m) return null
  return [m[1].length, line.replace(/\s+$/, '').length - 1]
}

function splitSystems(text: string): { systems: System[]; notes: string[] } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const systems: System[] = []
  const notes: string[] = []
  let cur: System | null = null
  let blanks = 0
  let pendingText: string[] = []
  let pendingPM: [number, number][] = []

  const close = () => {
    if (cur) systems.push(cur)
    cur = null
  }

  const parsed = lines.map((raw) => (raw.trim() && !readPalmMute(raw) ? readTabLine(raw) : null))
  /** labels of up to k tab lines from index i on, skipping blank lines, stopping at text */
  const labelsFrom = (i: number, k: number): (string | undefined)[] => {
    const out: (string | undefined)[] = []
    for (let j = i; j < lines.length && out.length < k; j++) {
      if (!lines[j].trim()) continue
      if (!parsed[j]) break
      out.push(parsed[j]!.label)
    }
    return out
  }

  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx]
    if (!raw.trim()) { blanks++; continue }
    const pm = readPalmMute(raw)
    if (pm) { close(); pendingPM.push(pm); blanks = 0; continue }
    const tl = parsed[idx]
    if (!tl) {
      close()
      pendingText.push(raw.trim())
      blanks = 0
      continue
    }
    // A repeated top-string name starts a new system only when the lines from here repeat the
    // current system's names in order: "E B G D A E" and "D A G D A D" stay one system.
    const c = cur as System | null
    let restarts = false
    if (c && tl.label !== undefined && c.lines.length >= 2 && c.lines.every((l) => l.label !== undefined)) {
      const ahead = labelsFrom(idx, c.lines.length)
      restarts = ahead.length >= 2 && ahead.every((l, k) => l !== undefined && sameLabel(l, c.lines[k].label!))
    }
    const startNew =
      !c ||
      blanks >= 2 ||
      restarts ||
      (blanks >= 1 && tl.label === undefined && c.lines.length >= 4)
    if (startNew) {
      close()
      cur = { lines: [], palmMute: pendingPM }
      pendingPM = []
      if (pendingText.length) {
        const heading = readHeading(pendingText[pendingText.length - 1])
        if (heading) {
          cur.heading = heading
          notes.push(...pendingText.slice(0, -1))
        } else notes.push(...pendingText)
        pendingText = []
      }
    }
    cur!.lines.push(tl)
    blanks = 0
  }
  close()
  notes.push(...pendingText)
  return { systems, notes }
}

const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
function pitchClass(label: string): number {
  const m = /^([A-Ga-g])(#|b)?/.exec(label)!
  return (PC[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12
}
const sameLabel = (a: string, b: string) => pitchClass(a) === pitchClass(b)

/** Groups the notes of a system into beats, in column order. */
function systemBeats(sys: System, strings: number): { beats: { col: number; beat: TabBeat; repeat: number }[]; bars: number[] } {
  const all: RawNote[] = []
  let bars: number[] = []
  sys.lines.slice(0, strings).forEach((l, idx) => {
    const t = tokenizeLine(l, idx + 1)
    all.push(...t.notes)
    if (t.bars.length > bars.length) bars = t.bars
  })
  all.sort((a, b) => a.col - b.col || a.string - b.string)
  const clusters: { col: number; end: number; notes: RawNote[] }[] = []
  for (const n of all) {
    const c = clusters[clusters.length - 1]
    if (c && n.col <= c.end && !c.notes.some((o) => o.string === n.string)) {
      c.notes.push(n)
      c.end = Math.max(c.end, n.end)
    } else clusters.push({ col: n.col, end: n.end, notes: [n] })
  }
  const beats = clusters.map((c) => {
    const inPM = sys.palmMute.some(([a, z]) => c.col >= a && c.col <= z)
    const notes: TabNote[] = c.notes
      .sort((a, b) => a.string - b.string)
      .map((n) => {
        const techniques = [...n.techniques]
        if (inPM && !techniques.includes('palmMute')) techniques.push('palmMute')
        return techniques.length ? { string: n.string, fret: n.fret, techniques } : { string: n.string, fret: n.fret }
      })
    return { col: c.col, beat: { notes }, repeat: Math.max(...c.notes.map((n) => n.repeat)) }
  })
  return { beats, bars }
}

/** Writes out "(x6)" repeats; hammer/slide links stay on the last copy only. */
function expandBeats(list: { beat: TabBeat; repeat: number }[]): TabBeat[] {
  const out: TabBeat[] = []
  for (const { beat, repeat } of list) {
    for (let r = 0; r < repeat; r++) {
      const last = r === repeat - 1
      out.push({
        notes: beat.notes.map((n) => {
          const t = (n.techniques ?? []).filter((x) => last || (x !== 'hammer' && x !== 'slide'))
          return t.length ? { ...n, techniques: t } : { string: n.string, fret: n.fret }
        }),
      })
    }
  }
  return out
}

const cloneBar = (b: TabBar): TabBar => JSON.parse(JSON.stringify(b))

/** Finds a tuning whose string names match the labels (highest first). */
export function guessTuning(labels: string[], presets: Record<string, TuningPreset> = TUNINGS): { name: string; notes: string[] } | null {
  const withOctaves = labels.every((l) => /\d$/.test(l))
  for (const [name, p] of Object.entries(presets)) {
    if (p.notes.length !== labels.length) continue
    const ok = p.notes.every((n, i) =>
      withOctaves ? noteNameToMidi(n) === safeMidi(labels[i]) : pitchClass(n) === pitchClass(labels[i]))
    if (ok) return { name, notes: [...p.notes] }
  }
  if (withOctaves && labels.every((l) => safeMidi(l) !== null)) {
    return { name: '', notes: labels.map((l) => midiToNoteName(safeMidi(l)!)) }
  }
  // Unknown tuning: build it upwards from a sensible lowest note (bass ≤ 5 strings, else guitar).
  const low = labels.length <= 5 ? 23 : 35 // B0 / B1
  const pcs = [...labels].reverse().map(pitchClass)
  const midi: number[] = []
  let m = low + ((pcs[0] - (low % 12) + 12) % 12)
  midi.push(m)
  for (const pc of pcs.slice(1)) {
    m = m + 1 + ((pc - ((m + 1) % 12) + 12) % 12)
    midi.push(m)
  }
  return { name: '', notes: midi.reverse().map(midiToNoteName) }
}

function safeMidi(label: string): number | null {
  try {
    const norm = label[0].toUpperCase() + label.slice(1)
    return noteNameToMidi(norm)
  } catch {
    return null
  }
}

/**
 * Whether file bytes are a text tab. Checked by content, because Android's picker may give
 * a document id instead of the file name, so ".txt" is not always visible.
 */
export function looksLikeTextTab(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192)
  if (head.length === 0 || head.includes(0)) return false // binary (Guitar Pro, zip)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return false
  }
  if (/^\s*</.test(text)) return false // MusicXML
  return parseAsciiTab(text).tracks.length > 0
}

/** `presets`: tunings to recognise from the string names (built-in by default; pass getTunings() for custom ones too). */
export function parseAsciiTab(text: string, presets: Record<string, TuningPreset> = TUNINGS): TabSong {
  const warnings: string[] = []
  const { systems, notes } = splitSystems(text)
  if (systems.length === 0) {
    return { tracks: [], notes, warnings: ['No tab lines found. A tab line looks like  e|--3--5--|  or  D --5--7-- .'] }
  }

  // String count: the most common system size.
  const sizes = new Map<number, number>()
  for (const s of systems) sizes.set(s.lines.length, (sizes.get(s.lines.length) ?? 0) + 1)
  const strings = [...sizes.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
  const skipped = systems.filter((s) => s.lines.length < strings).length
  if (skipped) warnings.push(`${skipped} group(s) of lines had fewer than ${strings} strings and were skipped.`)
  const extra = systems.filter((s) => s.lines.length > strings).length
  if (extra) warnings.push(`${extra} group(s) of lines had more than ${strings} strings; only the first ${strings} lines were read.`)

  const labelled = systems.find((s) => s.lines.length >= strings && s.lines.slice(0, strings).every((l) => l.label))
  const labels = labelled?.lines.slice(0, strings).map((l) => l.label!)

  // Sections: a heading starts one; systems before any heading form an unnamed one.
  type Section = { name?: string; repeat: number; bars: TabBar[] }
  const sections: Section[] = []
  let section: Section | null = null
  let open: TabBar | null = null // an unmeasured run still taking notes
  let repeatsWritten = 0
  let measuredSeen = false

  for (const sys of systems) {
    if (sys.lines.length < strings) continue
    if (sys.heading || !section) {
      open = null
      section = { name: sys.heading?.name, repeat: sys.heading?.repeat ?? 1, bars: [] }
      sections.push(section)
    }
    const { beats, bars } = systemBeats(sys, strings)
    if (beats.some((b) => b.repeat > 1)) repeatsWritten++
    const lineRepeat = Math.max(1, ...sys.lines.slice(0, strings).map((l) => l.repeat ?? 1))

    let sysBars: TabBar[]
    if (bars.length > 0) {
      // Bar lines: segment k lies between bar line k-1 and bar line k. A segment closed on
      // both sides is a bar even when empty; the open ends count only when they hold notes.
      measuredSeen = true
      const cuts = [...new Set(bars)].sort((a, b) => a - b)
      const groups: { beat: TabBeat; repeat: number }[][] = Array.from({ length: cuts.length + 1 }, () => [])
      for (const b of beats) groups[cuts.filter((c) => c < b.col).length].push(b)
      sysBars = groups
        .filter((g, k) => g.length > 0 || (k > 0 && k < cuts.length))
        .map((g) => ({ beats: expandBeats(g), measured: true }))
      open = null
    } else {
      sysBars = beats.length ? [{ beats: expandBeats(beats), measured: false }] : []
    }

    if (lineRepeat > 1) {
      open = null
      for (let r = 0; r < lineRepeat; r++) section.bars.push(...sysBars.map(cloneBar))
      continue
    }
    for (const b of sysBars) {
      if (!b.measured && open) open.beats.push(...b.beats)
      else {
        section.bars.push(b)
        open = b.measured ? null : b
      }
    }
  }

  const out: TabBar[] = []
  for (const s of sections) {
    for (let r = 0; r < s.repeat; r++) {
      s.bars.forEach((b, i) => {
        const c = cloneBar(b)
        delete c.section
        if (r === 0 && i === 0 && s.name) c.section = s.name
        out.push(c)
      })
    }
  }

  if (repeatsWritten) warnings.push('Repeat counts such as 1(x6) were written out as separate notes.')
  if (sections.some((s) => s.repeat > 1) || systems.some((s) => s.lines.some((l) => (l.repeat ?? 1) > 1))) {
    warnings.push('Repeated parts (x2, X4) were written out in full.')
  }
  if (!measuredSeen) warnings.push('The tab has no bar lines, so the notes have no rhythm yet: they are laid out evenly. Set the note length, then fix the rhythm in the editor.')

  const tuning = labels ? guessTuning(labels, presets) : null
  return {
    tracks: [{
      strings,
      labels,
      tuning: tuning?.notes,
      bars: out,
    }],
    notes,
    warnings,
  }
}
