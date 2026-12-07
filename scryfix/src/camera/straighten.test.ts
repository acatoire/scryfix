import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Quad } from './geometry'
import { proposeCorners, straightenPhoto } from './straighten'

// jsdom has neither canvas nor createImageBitmap: the photo is a `width × height` bitmap, the
// canvas hands back pixels painted by `paint`, and encodes to a JPEG one byte per pixel.
let paint: (x: number, y: number) => [number, number, number]
const drawImage = vi.fn()
const putImageData = vi.fn()
const closeBitmap = vi.fn()

function stubBrowser(bitmapWidth: number, bitmapHeight: number) {
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: bitmapWidth, height: bitmapHeight, close: closeBitmap }))
  vi.stubGlobal('ImageData', function (data: Uint8ClampedArray, width: number, height: number) {
    return { data, width, height }
  })
  // The code under test sizes the canvas before asking for its context.
  const getContext = function (this: HTMLCanvasElement) {
    const { width, height } = this
    return {
      drawImage,
      putImageData,
      getImageData: () => {
        const data = new Uint8ClampedArray(width * height * 4)
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) data.set([...paint(x / width, y / height), 255], (y * width + x) * 4)
        }
        return { data, width, height }
      },
    }
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    getContext as unknown as typeof HTMLCanvasElement.prototype.getContext,
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
    callback(new Blob([new Uint8Array(this.width * this.height)], { type: 'image/jpeg' }))
  })
}

const photo = new File(['raw'], 'photo-20261207-194503.jpg', { type: 'image/jpeg' })
// A light card in the middle of a dark table.
const cardOnTable = (x: number, y: number): [number, number, number] =>
  x >= 0.25 && x < 0.75 && y >= 0.2 && y < 0.8 ? [230, 225, 205] : [30, 32, 40]

beforeEach(() => {
  vi.clearAllMocks()
  paint = cardOnTable
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('proposeCorners', () => {
  it('looks for the card on a small copy of the photo', async () => {
    stubBrowser(3000, 4000)

    const quad = await proposeCorners(photo)

    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 192, 256)
    expect(quad![0].x).toBeCloseTo(0.25, 1)
    expect(quad![2].y).toBeCloseTo(0.8, 1)
    expect(closeBitmap).toHaveBeenCalled()
  })

  it('has no proposal, rather than an error, when the photo cannot be read', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('not an image')))
    expect(await proposeCorners(photo)).toBeNull()
  })
})

describe('straightenPhoto', () => {
  const CARD: Quad = [
    { x: 0.25, y: 0.27 },
    { x: 0.75, y: 0.27 },
    { x: 0.75, y: 0.73 },
    { x: 0.25, y: 0.73 },
  ]

  it('cuts the selection out at the photo’s own resolution and names the result after it', async () => {
    stubBrowser(200, 300)

    const file = await straightenPhoto(photo, CARD)

    // 100 × 138 px selected: close to a card's proportions, so snapped to 63:88 on its height.
    const written = putImageData.mock.calls[0][0] as { width: number; height: number; data: Uint8ClampedArray }
    expect(written.height).toBe(138)
    expect(written.width).toBe(Math.round((138 * 63) / 88))
    // Only card pixels made it into the result.
    expect(Array.from(written.data.slice(0, 3))).toEqual([230, 225, 205])
    expect(file.name).toBe('photo-20261207-194503-cropped.jpg')
    expect(file.type).toBe('image/jpeg')
    expect(file.size).toBe(written.width * written.height)
  })

  it('works on a reduced copy of a photo larger than the working limit', async () => {
    // A panorama strip, so the test does not grind through millions of pixels.
    stubBrowser(8192, 64)
    await straightenPhoto(photo, [
      { x: 0.5, y: 0 },
      { x: 0.51, y: 0 },
      { x: 0.51, y: 1 },
      { x: 0.5, y: 1 },
    ])

    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 4096, 32)
  })

  it('refuses a selection too small to be a picture', async () => {
    stubBrowser(200, 300)
    const speck: Quad = [
      { x: 0.5, y: 0.5 },
      { x: 0.51, y: 0.5 },
      { x: 0.51, y: 0.51 },
      { x: 0.5, y: 0.51 },
    ]
    await expect(straightenPhoto(photo, speck)).rejects.toThrow('too small')
  })

  it('refuses corners that all sit on one line', async () => {
    stubBrowser(200, 300)
    const line: Quad = [
      { x: 0.1, y: 0.1 },
      { x: 0.3, y: 0.3 },
      { x: 0.6, y: 0.6 },
      { x: 0.9, y: 0.9 },
    ]
    await expect(straightenPhoto(photo, line)).rejects.toThrow()
  })
})
