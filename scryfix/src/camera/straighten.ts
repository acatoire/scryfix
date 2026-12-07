// The browser side of cropping: getting pixels out of a photo file, and a file back out of pixels.
// The maths is in geometry.ts and detectCard.ts.

import { fitUnderLimit } from './camera'
import { detectCard } from './detectCard'
import { outputSize, warpPixels, type Pixels, type Quad } from './geometry'

// Detection only needs the card's outline; a small copy is faster and less sensitive to print detail.
const DETECTION_SIZE = 256
// The longest side the straightening works on. iOS refuses a canvas much above 16 megapixels, and
// two full copies of the pixels are held in memory while warping. A card filling a 4096-pixel frame
// is still scanned at over 1000 dpi.
const MAX_WORKING_SIDE = 4096

async function readPixels(photo: Blob, maxSide: number): Promise<Pixels> {
  const bitmap = await createImageBitmap(photo)
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Could not read the photo.')
    context.drawImage(bitmap, 0, 0, width, height)
    return context.getImageData(0, 0, width, height)
  } finally {
    bitmap.close()
  }
}

// Where the card seems to be, in normalized coordinates — null when no confident guess.
export async function proposeCorners(photo: Blob): Promise<Quad | null> {
  try {
    return detectCard(await readPixels(photo, DETECTION_SIZE))
  } catch {
    return null
  }
}

function toJpeg(pixels: Pixels): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = pixels.width
  canvas.height = pixels.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not write the photo.')
  context.putImageData(new ImageData(pixels.data as Uint8ClampedArray<ArrayBuffer>, pixels.width, pixels.height), 0, 0)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not write the photo.'))), 'image/jpeg', 0.92)
  })
}

// Cuts the quad (normalized corners) out of the photo and flattens it. The result is a new JPEG
// named after the original.
export async function straightenPhoto(photo: File, corners: Quad): Promise<File> {
  const source = await readPixels(photo, MAX_WORKING_SIDE)
  const quad = corners.map((corner) => ({ x: corner.x * source.width, y: corner.y * source.height })) as Quad
  const { width, height } = outputSize(quad)
  if (width < 8 || height < 8) throw new Error('The selected area is too small.')
  const warped = warpPixels(source, quad, width, height)
  if (!warped) throw new Error('These corners cannot be straightened.')
  const blob = await fitUnderLimit(await toJpeg(warped))
  return new File([blob], photo.name.replace(/\.[^.]*$/, '') + '-cropped.jpg', { type: 'image/jpeg' })
}
