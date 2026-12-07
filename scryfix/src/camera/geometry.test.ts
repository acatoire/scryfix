import { describe, expect, it } from 'vitest'
import {
  CARD_RATIO,
  applyHomography,
  clampPoint,
  defaultQuad,
  homography,
  isConvex,
  outputSize,
  quadArea,
  warpPixels,
  type Pixels,
  type Quad,
} from './geometry'

const SQUARE: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

// A keystoned card, as shot with the phone tipped back: narrower at the top.
const KEYSTONE: Quad = [
  { x: 30, y: 10 },
  { x: 70, y: 10 },
  { x: 90, y: 110 },
  { x: 10, y: 110 },
]

describe('clampPoint', () => {
  it('keeps a corner inside the photo', () => {
    expect(clampPoint({ x: -0.2, y: 1.4 })).toEqual({ x: 0, y: 1 })
    expect(clampPoint({ x: 0.3, y: 0.6 })).toEqual({ x: 0.3, y: 0.6 })
  })
})

describe('defaultQuad', () => {
  it('is a centred, card-shaped rectangle on a portrait photo', () => {
    const quad = defaultQuad(3000, 4000)
    const width = (quad[1].x - quad[0].x) * 3000
    const height = (quad[3].y - quad[0].y) * 4000
    expect(width / height).toBeCloseTo(CARD_RATIO, 3)
    expect(quad[0].x).toBeCloseTo(1 - quad[1].x)
    expect(quad[0].y).toBeCloseTo(1 - quad[3].y)
  })

  it('still fits when the photo is narrower than a card', () => {
    const quad = defaultQuad(1000, 4000)
    expect(quad[0].x).toBeGreaterThan(0)
    expect((quad[1].x - quad[0].x) * 1000).toBeCloseTo(900)
  })
})

describe('isConvex / quadArea', () => {
  it('accepts a plain quadrilateral and measures it', () => {
    expect(isConvex(SQUARE)).toBe(true)
    expect(quadArea(SQUARE)).toBeCloseTo(1)
    expect(isConvex(KEYSTONE)).toBe(true)
  })

  it('refuses a quad that crosses over itself', () => {
    expect(isConvex([SQUARE[0], SQUARE[2], SQUARE[1], SQUARE[3]])).toBe(false)
  })

  it('refuses a quad with a corner pushed inside, or three corners in a line', () => {
    expect(isConvex([SQUARE[0], SQUARE[1], { x: 0.2, y: 0.2 }, SQUARE[3]])).toBe(false)
    expect(isConvex([SQUARE[0], { x: 0.5, y: 0 }, SQUARE[1], SQUARE[3]])).toBe(false)
  })
})

describe('outputSize', () => {
  it('snaps a nearly card-shaped selection to a card’s exact proportions', () => {
    const size = outputSize(KEYSTONE)
    expect(size.width / size.height).toBeCloseTo(CARD_RATIO, 2)
    // The longest side of the selection is kept as measured.
    expect(size.height).toBe(Math.round(Math.hypot(20, 100)))
  })

  it('snaps a card lying on its side too', () => {
    const size = outputSize([
      { x: 0, y: 0 },
      { x: 880, y: 0 },
      { x: 880, y: 640 },
      { x: 0, y: 640 },
    ])
    expect(size).toEqual({ width: 880, height: 630 })
  })

  it('leaves any other shape as selected', () => {
    expect(
      outputSize([
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 400, y: 100 },
        { x: 0, y: 100 },
      ]),
    ).toEqual({ width: 400, height: 100 })
  })
})

describe('homography', () => {
  it('maps each corner of one quad onto the matching corner of the other', () => {
    const matrix = homography(SQUARE, KEYSTONE)!
    SQUARE.forEach((corner, index) => {
      const mapped = applyHomography(matrix, corner)
      expect(mapped.x).toBeCloseTo(KEYSTONE[index].x)
      expect(mapped.y).toBeCloseTo(KEYSTONE[index].y)
    })
  })

  it('keeps straight lines straight but not midpoints in the middle (it is a perspective, not a stretch)', () => {
    const matrix = homography(SQUARE, KEYSTONE)!
    const centre = applyHomography(matrix, { x: 0.5, y: 0.5 })
    expect(centre.x).toBeCloseTo(50)
    // The far (narrow) end is compressed: the centre lands above the middle of the keystone.
    expect(centre.y).toBeLessThan(60)
  })

  it('has no answer for corners that all sit on one line', () => {
    const line: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
    ]
    expect(homography(line, SQUARE)).toBeNull()
  })
})

function gradient(width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4
      data[index] = x * 10
      data[index + 1] = y * 10
      data[index + 2] = 7
      data[index + 3] = 255
    }
  }
  return { data, width, height }
}

describe('warpPixels', () => {
  it('returns the same picture when the selection is the whole photo', () => {
    const source = gradient(8, 6)
    const whole: Quad = [
      { x: 0, y: 0 },
      { x: 8, y: 0 },
      { x: 8, y: 6 },
      { x: 0, y: 6 },
    ]
    const warped = warpPixels(source, whole, 8, 6)!
    expect(Array.from(warped.data)).toEqual(Array.from(source.data))
  })

  it('cuts out exactly the selected rectangle', () => {
    const source = gradient(10, 10)
    const warped = warpPixels(
      source,
      [
        { x: 2, y: 3 },
        { x: 6, y: 3 },
        { x: 6, y: 8 },
        { x: 2, y: 8 },
      ],
      4,
      5,
    )!
    expect(warped.width).toBe(4)
    expect(warped.height).toBe(5)
    // First output pixel is source pixel (2, 3); last is (5, 7).
    expect(Array.from(warped.data.slice(0, 4))).toEqual([20, 30, 7, 255])
    expect(Array.from(warped.data.slice(-4))).toEqual([50, 70, 7, 255])
  })

  it('turns a photo a quarter-turn when the corners are given that way round', () => {
    const source = gradient(4, 4)
    // "Top-left" of the result is the photo's top-right corner, and so on clockwise.
    const turned = warpPixels(
      source,
      [
        { x: 4, y: 0 },
        { x: 4, y: 4 },
        { x: 0, y: 4 },
        { x: 0, y: 0 },
      ],
      4,
      4,
    )!
    expect(Array.from(turned.data.slice(0, 4))).toEqual([30, 0, 7, 255])
  })

  it('gives up on corners that cannot be straightened', () => {
    const line: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
    ]
    expect(warpPixels(gradient(4, 4), line, 4, 4)).toBeNull()
  })
})
