import { describe, expect, it } from 'vitest'
import { imageKind, isReadableImage } from './imageType'

const bytes = (head: number[] | string, pad = 32) => {
  const h = typeof head === 'string' ? [...head].map((c) => c.charCodeAt(0)) : head
  return new Uint8Array([...h, ...Array(pad).fill(0)])
}
const ftyp = (brand: string) => bytes([0, 0, 0, 24, ...[...`ftyp${brand}`].map((c) => c.charCodeAt(0))])

describe('imageKind', () => {
  it('recognises the readable formats by content', () => {
    expect(imageKind(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg')
    expect(imageKind(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png')
    expect(imageKind(bytes('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp')
    expect(imageKind(bytes('GIF89a'))).toBe('gif')
    expect(imageKind(bytes('BM'))).toBe('bmp')
    expect(imageKind(ftyp('avif'))).toBe('avif')
  })

  it('recognises HEIC, which is not readable', () => {
    for (const brand of ['heic', 'heix', 'mif1']) {
      expect(imageKind(ftyp(brand))).toBe('heic')
      expect(isReadableImage(ftyp(brand))).toBe(false)
    }
  })

  it('does not take tabs, Guitar Pro files, backups or video for images', () => {
    expect(imageKind(new TextEncoder().encode('F  ------5------\nC  ---------\n'))).toBeNull()
    expect(imageKind(bytes([0x50, 0x4b, 0x03, 0x04]))).toBeNull() // zip: .gp / .tabsvault
    expect(imageKind(ftyp('isom'))).toBeNull() // mp4
    expect(imageKind(new Uint8Array([0xff, 0xd8]))).toBeNull() // too short
  })
})
