import { isTauri } from './files'
import { PHOTO_SCHEMA, PHOTO_SYSTEM, parsePhotoReading, photoContext, type PhotoReading } from '../import/photoPrompt'

/**
 * Photo → tab, app side. The Anthropic API key is stored and used by the native side only
 * (src-tauri/src/photo.rs + the secure-store plugin); this file never sees it.
 */

/** The longest image edge Claude reads at full detail. */
const MAX_EDGE = 2576
/** The API takes images up to 5 MB; base64 adds a third, so stay under 3 MB of JPEG. */
const MAX_BYTES = 3_000_000

export interface PreparedImage {
  base64: string
  mediaType: 'image/jpeg'
  /** object URL for showing the photo next to the result; revoke when done */
  url: string
  width: number
  height: number
}

/** Rotates by EXIF, scales to MAX_EDGE, and encodes as JPEG under MAX_BYTES. */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * scale))
  const h = Math.max(1, Math.round(bmp.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff' // transparent PNGs: white paper, not black
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  let blob: Blob | null = null
  for (const q of [0.9, 0.8, 0.7, 0.55]) {
    blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', q))
    if (blob && blob.size <= MAX_BYTES) break
  }
  if (!blob) throw new Error('Could not read the image.')
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { base64: btoa(bin), mediaType: 'image/jpeg', url: URL.createObjectURL(blob), width: w, height: h }
}

export type PhotoErrorKind =
  | 'no_key' | 'bad_key' | 'billing' | 'permission' | 'too_large' | 'rate_limit' | 'overloaded'
  | 'server' | 'request' | 'network' | 'refusal' | 'truncated' | 'empty' | 'store' | 'unavailable'

export class PhotoError extends Error {
  kind: PhotoErrorKind
  constructor(kind: PhotoErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

/** Plain-language text for each failure. */
export function photoErrorText(e: unknown): string {
  if (!(e instanceof PhotoError)) return `Could not read the photo: ${e instanceof Error ? e.message : String(e)}`
  switch (e.kind) {
    case 'no_key': return 'Photo reading needs an Anthropic API key on this device. Press 🔑 API key to add it.'
    case 'bad_key': return 'The Anthropic API key was not accepted. Check it in the Anthropic console, then enter it again with 🔑 API key.'
    case 'billing': return 'Your Anthropic account has no credit or a billing problem. Check Billing in the Anthropic console.'
    case 'permission': return 'This API key is not allowed to use the model. Check the key’s workspace in the Anthropic console.'
    case 'rate_limit': return 'Too many requests, or your monthly spending limit was reached. Wait a minute, or raise the limit in the Anthropic console.'
    case 'overloaded': case 'server': return 'The Anthropic service is busy right now. Try again in a minute.'
    case 'too_large': return 'The photo is too large. Crop it to the tab and try again.'
    case 'network': return 'No connection to the Anthropic service. Check the internet connection and try again.'
    case 'refusal': return 'Claude declined to read this image.'
    case 'truncated': return 'This page has too much on it to read in one go. Crop the photo to half the page and read each half.'
    case 'empty': return 'No answer came back. Try again.'
    case 'unavailable': return 'Photo reading works in the installed app (Windows and Android), not in the browser version.'
    default: return `Could not read the photo: ${e.message}`
  }
}

type DevWindow = Window & { __tvPhotoMock?: (img: PreparedImage) => Promise<string> | string }

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

/** Whether this device can read photos at all (the installed app). */
export const photoSupported = () => isTauri() || (import.meta.env.DEV && !!(window as DevWindow).__tvPhotoMock)

export async function hasApiKey(): Promise<boolean> {
  if (!isTauri()) return !!(import.meta.env.DEV && (window as DevWindow).__tvPhotoMock)
  return invoke<boolean>('photo_key_status')
}

export async function saveApiKey(key: string): Promise<void> {
  if (!isTauri()) throw new PhotoError('unavailable', 'browser')
  await invoke('photo_key_set', { key })
}

export async function removeApiKey(): Promise<void> {
  if (!isTauri()) return
  await invoke('photo_key_clear')
}

/** Sends the photo to Claude; `onProgress` gets the characters written so far. */
export async function readTabPhoto(img: PreparedImage, tuning: string | null, onProgress?: (chars: number) => void): Promise<PhotoReading> {
  if (!isTauri()) {
    const mock = import.meta.env.DEV ? (window as DevWindow).__tvPhotoMock : undefined
    if (!mock) throw new PhotoError('unavailable', 'browser')
    return parsePhotoReading(await mock(img))
  }
  const { listen } = await import('@tauri-apps/api/event')
  const unlisten = onProgress ? await listen<number>('photo-progress', (e) => onProgress(e.payload)) : null
  try {
    const json = await invoke<string>('photo_read_tab', {
      image: img.base64,
      mediaType: img.mediaType,
      context: photoContext(tuning),
      system: PHOTO_SYSTEM,
      schema: PHOTO_SCHEMA,
    })
    try {
      return parsePhotoReading(json)
    } catch {
      throw new PhotoError('empty', 'The answer was not valid JSON.')
    }
  } catch (e) {
    if (e instanceof PhotoError) throw e
    const pe = e as { kind?: PhotoErrorKind; message?: string }
    if (pe && typeof pe === 'object' && pe.kind) throw new PhotoError(pe.kind, pe.message ?? '')
    throw new PhotoError('request', typeof e === 'string' ? e : String(e))
  } finally {
    unlisten?.()
  }
}
