/**
 * Chooses a string and fret for every note so the part is comfortable to play:
 * a best-path (Viterbi) search that keeps the hand in position, prefers lower
 * frets and keeps chords within a playable stretch.
 */

/** A position on the neck. string: 0 = highest-pitched string (alphaTex string 1). */
export interface Fretted {
  string: number
  fret: number
}

export interface FretOptions {
  /** open-string MIDI pitches, highest string first */
  tuning: number[]
  maxFret: number
  /** largest comfortable distance between fretted notes of one chord */
  maxStretch?: number
}

interface Candidate {
  frets: Fretted[]
  /** where the hand is (lowest fretted fret), null if all open strings */
  hand: number | null
  cost: number
}

function positionsFor(pitch: number, o: FretOptions): Fretted[] {
  const out: Fretted[] = []
  o.tuning.forEach((open, string) => {
    const fret = pitch - open
    if (fret >= 0 && fret <= o.maxFret) out.push({ string, fret })
  })
  return out
}

/** Chord shape cost (span, open strings); a single note costs nothing on its own. */
function staticCost(frets: Fretted[]): number {
  if (frets.length < 2) return 0
  const fretted = frets.filter((f) => f.fret > 0).map((f) => f.fret)
  const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0
  // In chords, open strings are slightly preferred (they ring and free fingers).
  return span * 0.4 + (frets.length - fretted.length) * -0.15
}

function candidatesFor(pitches: number[], o: FretOptions): Candidate[] {
  const maxStretch = o.maxStretch ?? 5
  // Highest pitches first: they have the fewest options, which prunes the search early.
  const ps = [...pitches].sort((a, b) => b - a).slice(0, o.tuning.length)
  const results: Candidate[] = []
  const used = new Set<number>()
  const chosen: Fretted[] = []
  const walk = (i: number) => {
    if (results.length > 400) return
    if (i === ps.length) {
      const fretted = chosen.filter((f) => f.fret > 0).map((f) => f.fret)
      if (fretted.length && Math.max(...fretted) - Math.min(...fretted) > maxStretch) return
      const frets = [...chosen]
      results.push({ frets, hand: fretted.length ? Math.min(...fretted) : null, cost: staticCost(frets) })
      return
    }
    for (const p of positionsFor(ps[i], o)) {
      if (used.has(p.string)) continue
      used.add(p.string)
      chosen.push(p)
      walk(i + 1)
      chosen.pop()
      used.delete(p.string)
    }
  }
  walk(0)
  return results.sort((a, b) => a.cost - b.cost).slice(0, 60)
}

/** Average string index of all notes of a candidate (null if none). */
function meanString(c: Candidate): number | null {
  return c.frets.length ? c.frets.reduce((a, f) => a + f.string, 0) / c.frets.length : null
}

/** Frets the hand covers from index-finger fret h: 4 frets, 5 in low positions (stretch). */
const reach = (h: number) => (h <= 3 ? 4 : 3)

/** Hand positions (index-finger fret) from which a candidate can be played, with a stretch cost. */
function handsFor(c: Candidate): { h: number; stretch: number }[] {
  const fretted = c.frets.filter((f) => f.fret > 0).map((f) => f.fret)
  if (!fretted.length) return []
  const lo = Math.min(...fretted), hi = Math.max(...fretted)
  const out: { h: number; stretch: number }[] = []
  for (let h = Math.max(1, hi - 4); h <= lo; h++) if (hi <= h + reach(h)) out.push({ h, stretch: 0 })
  return out.length ? out : [{ h: lo, stretch: 0.3 * (hi - lo - reach(lo)) }]
}

/*
 * Fingering model, tuned on the creator's own playing (D-standard bass):
 *   riff 1  B1 C2 F2 C2 G1 G#1… → G4 G5 C5 G5 G0 G1…   (hand in first position)
 *   riff 2  D2 A2 D3 C3 A#2…    → G7 C9 F9 F7 C10…     (hand in 7th position: D3 = F9 fixes it)
 * The hand sits in a position (index-finger fret h) and plays everything it can from
 * there: notes inside the box are free, every position shift costs a lot. String crossings
 * cost a little, open strings a little once the hand is placed (clearly more above fret 5),
 * and lower positions are preferred only slightly.
 */
const SHIFT = 0.6
const SHIFT_PER_FRET = 0.05
const CROSSING = 0.1
const HEIGHT = 0.015

interface State { cand: number; h: number; cost: number; from: number }

/**
 * Returns, for each event, the frets to play. Pitches that cannot be played on the
 * instrument at all are left out (they appear in `dropped`).
 */
export function assignFrets(events: number[][], o: FretOptions): { positions: Fretted[][]; dropped: number } {
  let dropped = 0
  const layers: Candidate[][] = events.map((pitches) => {
    let playable = pitches.filter((p) => positionsFor(p, o).length > 0).sort((a, b) => a - b)
    dropped += pitches.length - playable.length
    let c = playable.length ? candidatesFor(playable, o) : []
    // Chord too wide (or too many notes) to play: drop the highest note until it fits.
    while (c.length === 0 && playable.length > 1) {
      playable = playable.slice(0, -1)
      dropped++
      c = candidatesFor(playable, o)
    }
    return c.length ? c : [{ frets: [], hand: null, cost: 0 }]
  })

  // Viterbi over (candidate, hand position). h = 0: the hand has not been placed yet.
  const states: State[][] = []
  layers.forEach((layer, i) => {
    const next = new Map<string, State>()
    const offer = (cand: number, h: number, cost: number, from: number) => {
      const key = cand + ':' + h
      const cur = next.get(key)
      if (!cur || cost < cur.cost) next.set(key, { cand, h, cost, from })
    }
    layer.forEach((cand, ci) => {
      const hands = handsFor(cand)
      const base = cand.cost
      if (i === 0) {
        if (!hands.length) offer(ci, 0, base - 0.05, -1)
        for (const { h, stretch } of hands) offer(ci, h, base + stretch + SHIFT_PER_FRET * (h - 1) + HEIGHT * Math.max(0, h - 5), -1)
        return
      }
      states[i - 1].forEach((p, pi) => {
        const prev = layers[i - 1][p.cand]
        const a = meanString(prev), b = meanString(cand)
        const crossing = a !== null && b !== null ? Math.abs(a - b) * CROSSING : 0
        if (!hands.length) {
          // open strings only: the hand stays where it is
          const open = p.h === 0 ? -0.05 : p.h > 5 ? 0.4 : 0.05
          offer(ci, p.h, p.cost + base + crossing + open, pi)
          return
        }
        for (const { h, stretch } of hands) {
          // first placement: like moving there from first position; then every shift is costly
          const shift = p.h === 0 ? SHIFT_PER_FRET * (h - 1) : h !== p.h ? SHIFT + SHIFT_PER_FRET * Math.abs(h - p.h) : 0
          // height is paid when the hand moves there, not on every note: a player who sits in
          // 7th position stays there to the end of the song (take 7 drifted to 2nd position)
          const height = h !== p.h ? HEIGHT * Math.max(0, h - 5) : 0
          offer(ci, h, p.cost + base + stretch + crossing + shift + height, pi)
        }
      })
    })
    // keep the search small on long songs
    states.push([...next.values()].sort((x, y) => x.cost - y.cost).slice(0, 120))
  })

  const positions: Fretted[][] = new Array(layers.length)
  if (layers.length) {
    let k = 0
    for (let i = layers.length - 1; i >= 0; i--) {
      const st = states[i][k]
      positions[i] = layers[i][st.cand].frets
      k = st.from
    }
  }
  return { positions, dropped }
}
