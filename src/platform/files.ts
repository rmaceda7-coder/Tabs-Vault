/**
 * Platform file helpers. Inside the Tauri app (Windows / Android) files go
 * through native save dialogs; in a plain browser they download.
 */

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export interface FileFilter {
  name: string
  extensions: string[]
}

/** Asks where to save and writes the bytes. Returns false if the user cancelled. */
export async function saveBytes(bytes: Uint8Array, suggestedName: string, filters: FileFilter[] = []): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const { writeFile } = await import('@tauri-apps/plugin-fs')
    const path = await save({ defaultPath: suggestedName, filters })
    if (!path) return false
    await writeFile(path, bytes)
    return true
  }
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = suggestedName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}

export interface PickedFile {
  name: string
  bytes: Uint8Array
}

const isAndroid = () => /Android/i.test(navigator.userAgent)

/**
 * Lets the user pick one or more files and returns their contents, or [] if cancelled.
 * In the native app this uses the system picker and reads the file through the
 * platform (on Android the WebView file input can report freshly written files as empty).
 */
export async function pickFiles(opts: { multiple?: boolean; extensions?: string[]; filterName?: string } = {}): Promise<PickedFile[]> {
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const { readFile } = await import('@tauri-apps/plugin-fs')
    const picked = await open({
      multiple: opts.multiple ?? false,
      // Android's picker filters by MIME type and greys out unknown extensions like .gp, so show everything there.
      filters: !isAndroid() && opts.extensions?.length ? [{ name: opts.filterName ?? 'Supported files', extensions: opts.extensions }] : undefined,
    })
    if (!picked) return []
    const paths = Array.isArray(picked) ? picked : [picked]
    const out: PickedFile[] = []
    for (const p of paths) out.push({ name: fileNameFromPath(p), bytes: await readFile(p) })
    return out
  }

  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = opts.multiple ?? false
    if (opts.extensions?.length) input.accept = opts.extensions.map((e) => '.' + e).join(',')
    input.onchange = async () => {
      const files = Array.from(input.files ?? [])
      resolve(await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))))
    }
    input.oncancel = () => resolve([])
    input.click()
  })
}

/** Last path segment of a file path or (Android) content:// URI. */
export function fileNameFromPath(p: string): string {
  let s = p
  try { s = decodeURIComponent(p) } catch { /* keep raw */ }
  return s.split(/[\\/:]/).filter(Boolean).pop() ?? 'file'
}

/**
 * A file name without its extension, usable as a song title. Android's picker can hand back
 * an opaque document id ("39") instead of the name: that gives '' (shown as "Untitled").
 */
export function readableBaseName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '')
  return /[A-Za-z]/.test(base) ? base : ''
}

export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'song'
}
