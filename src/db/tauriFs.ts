import type { FsAdapter } from './fileBackend'

/** FsAdapter over @tauri-apps/plugin-fs, rooted at <app data dir>/vault. */
export async function createTauriFs(): Promise<{ fs: FsAdapter; location: string }> {
  const tfs = await import('@tauri-apps/plugin-fs')
  const { appDataDir, join } = await import('@tauri-apps/api/path')
  const { BaseDirectory } = tfs
  const opt = { baseDir: BaseDirectory.AppData }
  const root = 'vault'
  const p = (rel: string) => (rel ? `${root}/${rel}` : root)

  await tfs.mkdir(root, { ...opt, recursive: true })

  const fs: FsAdapter = {
    exists: (rel) => tfs.exists(p(rel), opt),
    readText: (rel) => tfs.readTextFile(p(rel), opt),
    writeText: (rel, data) => tfs.writeTextFile(p(rel), data, opt),
    readBytes: (rel) => tfs.readFile(p(rel), opt),
    writeBytes: (rel, data) => tfs.writeFile(p(rel), data, opt),
    rename: (a, b) => tfs.rename(p(a), p(b), { oldPathBaseDir: BaseDirectory.AppData, newPathBaseDir: BaseDirectory.AppData }),
    copy: (a, b) => tfs.copyFile(p(a), p(b), { fromPathBaseDir: BaseDirectory.AppData, toPathBaseDir: BaseDirectory.AppData }),
    remove: (rel) => tfs.remove(p(rel), opt),
    mkdir: (rel) => tfs.mkdir(p(rel), { ...opt, recursive: true }),
    list: async (rel) => {
      if (!(await tfs.exists(p(rel), opt))) return []
      return (await tfs.readDir(p(rel), opt)).filter((e) => e.isFile).map((e) => e.name)
    },
  }
  return { fs, location: await join(await appDataDir(), root) }
}
