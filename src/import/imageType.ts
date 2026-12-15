/**
 * Recognises photos by their first bytes. Android's picker can hide the file name ("49"),
 * so the extension alone is not enough.
 */

export type ImageKind = 'jpeg' | 'png' | 'webp' | 'gif' | 'bmp' | 'avif' | 'heic'

/** Formats the app can read (the WebView decodes them); HEIC is recognised but not readable. */
export const READABLE_IMAGES: readonly ImageKind[] = ['jpeg', 'png', 'webp', 'gif', 'bmp', 'avif']

/** Extensions offered in file pickers (HEIC included, so it gets a clear message instead of being hidden). */
export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'bmp', 'avif', 'heic', 'heif']

const ascii = (b: Uint8Array, from: number, len: number) => String.fromCharCode(...b.subarray(from, from + len))

export function imageKind(b: Uint8Array): ImageKind | null {
  if (b.length < 12) return null
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png'
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp'
  if (ascii(b, 0, 4) === 'GIF8') return 'gif'
  if (b[0] === 0x42 && b[1] === 0x4d && b.length > 26) return 'bmp'
  // ISO-BMFF: "....ftyp<brand>"; AVIF and HEIC share the container
  if (ascii(b, 4, 4) === 'ftyp') {
    const brands = ascii(b, 8, Math.min(b.length - 8, 32))
    if (/avi[fs]/.test(brands)) return 'avif'
    if (/hei[cxms]|hev[cx]|mif1|msf1/.test(brands)) return 'heic'
  }
  return null
}

export const isReadableImage = (b: Uint8Array) => {
  const k = imageKind(b)
  return k !== null && READABLE_IMAGES.includes(k)
}

export const HEIC_HELP =
  'This photo is in HEIC format, which TabsVault cannot open yet. Save it as JPEG instead: on Android, Gallery or Google Photos → Share or Export as JPEG (or set the camera to JPEG); on an iPhone, Settings → Camera → Formats → Most Compatible.'
