/**
 * Song titles in the library stay distinguishable: a title that is already taken gets the next
 * free number ("Riff" → "Riff 2"), and no title at all becomes "Recording 1", "Recording 2", …
 * (before, every in-app recording was saved as "Untitled"). Comparison ignores case and
 * surrounding spaces.
 */
export function uniqueTitle(wanted: string, existing: string[], fallback = 'Recording'): string {
  const taken = new Set(existing.map((t) => t.trim().toLowerCase()))
  const base = wanted.trim()
  if (base && base.toLowerCase() !== 'untitled' && !taken.has(base.toLowerCase())) return base
  const stem = base && base.toLowerCase() !== 'untitled' ? base : fallback
  for (let n = stem === base ? 2 : 1; ; n++) {
    const candidate = `${stem} ${n}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}
