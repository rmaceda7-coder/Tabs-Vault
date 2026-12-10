import { byName, byTitle, type Band, type SongMeta, type StoredSong, type VaultBackend } from './types'

/**
 * Library stored as plain files, so it survives WebView data being cleared and
 * can be inspected or copied by hand:
 *
 *   vault/library.json            bands + song metadata (previous copy in library.json.bak)
 *   vault/songs/<id>.gp           current version of each song (Guitar Pro 7)
 *   vault/history/<id>/<ms>.gp    previous versions, newest MAX_VERSIONS kept
 *
 * Every write goes to a .tmp file first and is then renamed over the target,
 * so a crash mid-write never leaves a half-written file behind.
 */

/** Minimal filesystem the backend needs; paths are relative to the vault root. */
export interface FsAdapter {
  exists(path: string): Promise<boolean>
  readText(path: string): Promise<string>
  writeText(path: string, data: string): Promise<void>
  readBytes(path: string): Promise<Uint8Array>
  writeBytes(path: string, data: Uint8Array): Promise<void>
  rename(from: string, to: string): Promise<void>
  copy(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
  mkdir(path: string): Promise<void>
  /** File names (not paths) directly inside a directory; [] if it does not exist. */
  list(path: string): Promise<string[]>
}

interface LibraryFile {
  format: 'tabsvault-library'
  version: 1
  bands: Band[]
  songs: SongMeta[]
}

export const MAX_VERSIONS = 10
const LIB = 'library.json'
const LIB_BAK = 'library.json.bak'

export class FileBackend implements VaultBackend {
  readonly kind = 'files' as const
  private lib: LibraryFile | null = null
  private queue: Promise<unknown> = Promise.resolve()

  /**
   * @param recoverMeta rebuilds metadata for a song file that exists on disk but is
   *   missing from library.json (e.g. the app was killed between the two writes).
   */
  private readonly fs: FsAdapter
  private readonly recoverMeta?: (id: string, gp: Uint8Array) => SongMeta | null

  constructor(fs: FsAdapter, recoverMeta?: (id: string, gp: Uint8Array) => SongMeta | null) {
    this.fs = fs
    this.recoverMeta = recoverMeta
  }

  /** Runs write operations one at a time, in order. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async atomicWriteText(path: string, data: string) {
    await this.fs.writeText(path + '.tmp', data)
    await this.fs.rename(path + '.tmp', path)
  }

  private async atomicWriteBytes(path: string, data: Uint8Array) {
    await this.fs.writeBytes(path + '.tmp', data)
    await this.fs.rename(path + '.tmp', path)
  }

  private async tryRead(path: string): Promise<LibraryFile | null> {
    if (!(await this.fs.exists(path))) return null
    try {
      const parsed = JSON.parse(await this.fs.readText(path)) as LibraryFile
      if (parsed?.format !== 'tabsvault-library' || !Array.isArray(parsed.songs) || !Array.isArray(parsed.bands)) return null
      return parsed
    } catch {
      return null
    }
  }

  private async library(): Promise<LibraryFile> {
    if (this.lib) return this.lib
    await this.fs.mkdir('songs')
    await this.fs.mkdir('history')
    const lib = (await this.tryRead(LIB)) ?? (await this.tryRead(LIB_BAK)) ?? { format: 'tabsvault-library', version: 1, bands: [], songs: [] }

    // Recover song files that are on disk but not listed (crash between writes).
    let recovered = false
    if (this.recoverMeta) {
      const known = new Set(lib.songs.map((s) => s.id))
      for (const name of await this.fs.list('songs')) {
        if (!name.endsWith('.gp')) continue
        const id = name.slice(0, -3)
        if (known.has(id)) continue
        try {
          const meta = this.recoverMeta(id, await this.fs.readBytes(`songs/${name}`))
          if (meta) { lib.songs.push(meta); recovered = true }
        } catch { /* unreadable file: leave it on disk untouched */ }
      }
    }
    this.lib = lib
    if (recovered) await this.writeLibrary()
    return lib
  }

  private async writeLibrary() {
    if (!this.lib) return
    if (await this.fs.exists(LIB)) await this.fs.copy(LIB, LIB_BAK)
    await this.atomicWriteText(LIB, JSON.stringify(this.lib, null, 1))
  }

  async listBands() {
    return [...(await this.library()).bands].sort(byName)
  }

  saveBand(band: Band) {
    return this.serial(async () => {
      const lib = await this.library()
      lib.bands = [...lib.bands.filter((b) => b.id !== band.id), band]
      await this.writeLibrary()
    })
  }

  deleteBand(id: string) {
    return this.serial(async () => {
      const lib = await this.library()
      lib.bands = lib.bands.filter((b) => b.id !== id)
      lib.songs = lib.songs.map((s) => (s.bandId === id ? { ...s, bandId: null } : s))
      await this.writeLibrary()
    })
  }

  async listSongs() {
    return [...(await this.library()).songs].sort(byTitle)
  }

  async getSong(id: string): Promise<StoredSong | null> {
    const meta = (await this.library()).songs.find((s) => s.id === id)
    if (!meta || !(await this.fs.exists(`songs/${id}.gp`))) return null
    return { meta, gp: await this.fs.readBytes(`songs/${id}.gp`) }
  }

  saveSong(meta: SongMeta, gp: Uint8Array, opts: { keepVersion?: boolean } = {}) {
    return this.serial(async () => {
      const lib = await this.library()
      const path = `songs/${meta.id}.gp`
      if (opts.keepVersion !== false && (await this.fs.exists(path))) {
        const old = await this.fs.readBytes(path)
        if (!sameBytes(old, gp)) await this.keepVersion(meta.id, old)
      }
      await this.atomicWriteBytes(path, gp)
      lib.songs = [...lib.songs.filter((s) => s.id !== meta.id), meta]
      await this.writeLibrary()
    })
  }

  private async keepVersion(id: string, gp: Uint8Array) {
    const dir = `history/${id}`
    await this.fs.mkdir(dir)
    // Always newer than every existing version, even for several saves within one millisecond.
    const newest = (await this.versionStamps(id))[0] ?? 0
    const stamp = Math.max(Date.now(), newest + 1)
    await this.fs.writeBytes(`${dir}/${stamp}.gp`, gp)
    const versions = await this.versionStamps(id)
    for (const old of versions.slice(MAX_VERSIONS)) await this.fs.remove(`${dir}/${old}.gp`)
  }

  private async versionStamps(id: string): Promise<number[]> {
    return (await this.fs.list(`history/${id}`))
      .filter((n) => n.endsWith('.gp'))
      .map((n) => Number(n.slice(0, -3)))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => b - a)
  }

  async listVersions(id: string) {
    return (await this.versionStamps(id)).map((stamp) => ({ stamp }))
  }

  async getVersion(id: string, stamp: number) {
    const path = `history/${id}/${stamp}.gp`
    return (await this.fs.exists(path)) ? this.fs.readBytes(path) : null
  }

  deleteSong(id: string) {
    return this.serial(async () => {
      const lib = await this.library()
      const path = `songs/${id}.gp`
      // Keep the last content as a version so an accidental delete can still be recovered by hand.
      if (await this.fs.exists(path)) {
        await this.keepVersion(id, await this.fs.readBytes(path))
        await this.fs.remove(path)
      }
      lib.songs = lib.songs.filter((s) => s.id !== id)
      await this.writeLibrary()
    })
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** In-memory FsAdapter for tests. */
export class MemoryFs implements FsAdapter {
  files = new Map<string, Uint8Array>()
  dirs = new Set<string>([''])
  failNextRename = false

  async exists(p: string) { return this.files.has(p) || this.dirs.has(p) }
  async readText(p: string) { return new TextDecoder().decode(this.get(p)) }
  async writeText(p: string, d: string) { this.files.set(p, new TextEncoder().encode(d)) }
  async readBytes(p: string) { return this.get(p).slice() }
  async writeBytes(p: string, d: Uint8Array) { this.files.set(p, d.slice()) }
  async rename(a: string, b: string) {
    if (this.failNextRename) { this.failNextRename = false; throw new Error('simulated crash') }
    this.files.set(b, this.get(a)); this.files.delete(a)
  }
  async copy(a: string, b: string) { this.files.set(b, this.get(a).slice()) }
  async remove(p: string) { this.files.delete(p) }
  async mkdir(p: string) { this.dirs.add(p) }
  async list(dir: string) {
    const prefix = dir + '/'
    return [...this.files.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/')).map((k) => k.slice(prefix.length))
  }
  private get(p: string) {
    const f = this.files.get(p)
    if (!f) throw new Error('ENOENT ' + p)
    return f
  }
}
