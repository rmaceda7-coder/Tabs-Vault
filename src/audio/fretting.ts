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

function staticCost(frets: Fretted[]): number {
  const fretted = frets.filter((f) => f.fret > 0).map((f) => f.fret)
  const avg = fretted.length ? fretted.reduce((a, b) => a + b, 0) / fretted.length : 0
  const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0
  // Frets 0–5 are first position and cost nothing; higher up the neck costs a little.
  // In chords, open strings are slightly preferred (they ring and free fingers).
  const opens = frets.length > 1 ? frets.length - fretted.length : 0
  return Math.max(0, avg - 5) * 0.12 + span * 0.4 + opens * -0.15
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

/*
 * Movement cost between two consecutive events, tuned on the creator's own fingering
 * (D-standard bass riff B1 C2 F2 C2 G1 G#1… played G4 G5 C5 G5 G0 G1…):
 * - the hand covers a 4-fret box (index on 1 → pinky on 5 in first position), so moves
 *   inside it are cheap; real position shifts cost more the further they go;
 * - every string crossing costs a little: stepwise lines stay on one string;
 * - an open string is a tiny bit dearer than a fretted note once the hand is placed
 *   (and clearly dearer above first position); before anything is fretted, open wins.
 */
function moveCost(prev: Candidate, next: Candidate, lastHand: number | null): number {
  const from = prev.hand ?? lastHand
  const to = next.hand
  const a = meanString(prev), b = meanString(next)
  const crossing = a !== null && b !== null ? Math.abs(a - b) * 0.3 : 0
  if (to === null) return crossing + (from === null ? -0.05 : from > 5 ? 0.4 : 0.05)
  if (from === null) return crossing
  const d = Math.abs(to - from)
  const shift = d <= 4 ? d * 0.1 : 0.4 + (d - 4) * 0.6
  return shift + crossing
}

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

  // Viterbi over the layers.
  const best: { cost: number; from: number; hand: number | null }[][] = []
  layers.forEach((layer, i) => {
    best.push(layer.map((cand) => {
      if (i === 0) return { cost: cand.cost, from: -1, hand: cand.hand }
      let b = { cost: Infinity, from: 0, hand: cand.hand as number | null }
      layers[i - 1].forEach((prev, j) => {
        const p = best[i - 1][j]
        const c = p.cost + cand.cost + moveCost(prev, cand, p.hand)
        if (c < b.cost) b = { cost: c, from: j, hand: cand.hand ?? p.hand }
      })
      return b
    }))
  })

  const positions: Fretted[][] = new Array(layers.length)
  if (layers.length) {
    let j = best[best.length - 1].reduce((bi, v, k, arr) => (v.cost < arr[bi].cost ? k : bi), 0)
    for (let i = layers.length - 1; i >= 0; i--) {
      positions[i] = layers[i][j].frets
      j = best[i][j].from
    }
  }
  return { positions, dropped }
}
