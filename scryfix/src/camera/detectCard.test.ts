import { describe, expect, it } from 'vitest'
import { detectCard } from './detectCard'
import type { Pixels, Point } from './geometry'

type Colour = [number, number, number]
const TABLE: Colour = [40, 44, 52]
const CARD: Colour = [225, 220, 200]

// Paints `inside(x, y)` in the card colour on a table-coloured photo.
function photo(width: number, height: number, inside: (x: number, y: number) => boolean, table = TABLE, card = CARD): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = inside(x + 0.5, y + 0.5) ? card : table
      data.set([r, g, b, 255], (y * width + x) * 4)
    }
  }
  return { data, width, height }
}

function insideQuad(corners: Point[]) {
  return (x: number, y: number) =>
    corners.every((a, index) => {
      const b = corners[(index + 1) % corners.length]
      return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0
    })
}

function expectNear(actual: Point, x: number, y: number, tolerance = 0.03) {
  expect(Math.abs(actual.x - x)).toBeLessThan(tolerance)
  expect(Math.abs(actual.y - y)).toBeLessThan(tolerance)
}

describe('detectCard', () => {
  it('finds an upright card on a plain table', () => {
    const quad = detectCard(photo(120, 160, (x, y) => x >= 30 && x < 90 && y >= 40 && y < 124))!
    expectNear(quad[0], 30 / 120, 40 / 160)
    expectNear(quad[1], 90 / 120, 40 / 160)
    expectNear(quad[2], 90 / 120, 124 / 160)
    expectNear(quad[3], 30 / 120, 124 / 160)
  })

  it('finds the four corners of a card shot at an angle', () => {
    const corners = [
      { x: 45, y: 30 },
      { x: 95, y: 36 },
      { x: 104, y: 130 },
      { x: 28, y: 122 },
    ]
    const quad = detectCard(photo(128, 160, insideQuad(corners)))!
    corners.forEach((corner, index) => expectNear(quad[index], corner.x / 128, corner.y / 160, 0.04))
  })

  it('works the other way round too: a dark card on a light table', () => {
    const quad = detectCard(photo(120, 160, (x, y) => x >= 30 && x < 90 && y >= 40 && y < 124, [240, 240, 235], [20, 20, 25]))
    expect(quad).not.toBeNull()
  })

  it('ignores specks next to the card', () => {
    const quad = detectCard(
      photo(120, 160, (x, y) => (x >= 30 && x < 90 && y >= 40 && y < 124) || (x >= 5 && x < 9 && y >= 5 && y < 9)),
    )!
    expectNear(quad[0], 30 / 120, 40 / 160)
  })

  it('has no proposal for a photo with nothing on it', () => {
    expect(detectCard(photo(80, 100, () => false))).toBeNull()
  })

  it('has no proposal when the object is too small to be the card', () => {
    expect(detectCard(photo(100, 100, (x, y) => x >= 45 && x < 55 && y >= 45 && y < 55))).toBeNull()
  })

  it('has no proposal when the card fills the photo to its edges', () => {
    expect(detectCard(photo(100, 100, () => true))).toBeNull()
  })

  it('has no proposal for a hollow frame: its corners span an area it does not fill', () => {
    const frame = (x: number, y: number) =>
      x >= 10 && x < 90 && y >= 10 && y < 90 && !(x >= 16 && x < 84 && y >= 16 && y < 84)
    expect(detectCard(photo(100, 100, frame))).toBeNull()
  })

  it('has no proposal for an empty image', () => {
    expect(detectCard({ data: new Uint8ClampedArray(0), width: 0, height: 0 })).toBeNull()
  })
})
