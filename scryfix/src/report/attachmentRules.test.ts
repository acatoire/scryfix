import { describe, expect, it } from 'vitest'
import { JPEG_BYTES, PNG_BYTES, jpegFile, pngFile } from '../test-utils/imageFixtures'
import { MAX_ATTACHMENT_BYTES, formatBytes, inspectAttachmentFile, sniffImageFormat } from './attachmentRules'

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))

describe('sniffImageFormat', () => {
  it('recognizes each accepted format from its first bytes', () => {
    expect(sniffImageFormat(PNG_BYTES)).toBe('png')
    expect(sniffImageFormat(JPEG_BYTES)).toBe('jpeg')
    expect(sniffImageFormat(new Uint8Array(ascii('GIF87a')))).toBe('gif')
    expect(sniffImageFormat(new Uint8Array(ascii('GIF89a')))).toBe('gif')
    expect(sniffImageFormat(new Uint8Array(ascii('RIFF\0\0\0\0WEBPVP8 ')))).toBe('webp')
    expect(sniffImageFormat(new Uint8Array([0, 0, 0, 28, ...ascii('ftypavif')]))).toBe('avif')
    expect(sniffImageFormat(new Uint8Array([0, 0, 0, 28, ...ascii('ftypavis')]))).toBe('avif')
  })

  it('returns null for anything else, including HEIC and SVG', () => {
    expect(sniffImageFormat(new Uint8Array([0, 0, 0, 28, ...ascii('ftypheic')]))).toBeNull()
    expect(sniffImageFormat(new Uint8Array(ascii('<svg xmlns="http')))).toBeNull()
    expect(sniffImageFormat(new Uint8Array())).toBeNull()
  })
})

describe('inspectAttachmentFile', () => {
  it('accepts an image and reports its real format, whatever it is named', async () => {
    expect(await inspectAttachmentFile(pngFile())).toEqual({ ok: true, format: 'png' })
    // Named .png, typed image/png by the browser — but the content is a JPEG.
    expect(await inspectAttachmentFile(new File([JPEG_BYTES], 'scan.png', { type: 'image/png' }))).toEqual({
      ok: true,
      format: 'jpeg',
    })
    expect(await inspectAttachmentFile(jpegFile('IMG_1234.JPG'))).toEqual({ ok: true, format: 'jpeg' })
  })

  it('rejects a file that only claims to be an image', async () => {
    const result = await inspectAttachmentFile(new File(['<html>'], 'card.png', { type: 'image/png' }))
    expect(result).toEqual({ ok: false, reason: 'is not a supported image — use PNG, JPEG, GIF, WebP or AVIF.' })
  })

  it('rejects a file over the size limit without reading it', async () => {
    const file = pngFile()
    Object.defineProperty(file, 'size', { value: MAX_ATTACHMENT_BYTES + 1 })
    const result = await inspectAttachmentFile(file)
    expect(result.ok).toBe(false)
    expect(result).toMatchObject({ reason: expect.stringMatching(/^is 10\.0 MB — the limit is 10\.0 MB/) })
  })

  it('accepts a file exactly at the limit', async () => {
    const file = pngFile()
    Object.defineProperty(file, 'size', { value: MAX_ATTACHMENT_BYTES })
    expect((await inspectAttachmentFile(file)).ok).toBe(true)
  })

  it('reports a file that cannot be read', async () => {
    const file = pngFile()
    file.slice = () => {
      throw new Error('gone')
    }
    expect(await inspectAttachmentFile(file)).toEqual({ ok: false, reason: 'could not be read.' })
  })
})

describe('formatBytes', () => {
  it('uses KB below 1 MB and MB above', () => {
    expect(formatBytes(500)).toBe('1 KB')
    expect(formatBytes(300 * 1024)).toBe('300 KB')
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB')
  })
})
