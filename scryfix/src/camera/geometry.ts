// Plane geometry for cropping a card out of a photo: the four corners the user places, and the
// perspective transform that turns that quadrilateral back into a rectangle. Pure functions.
//
// A point is in "normalized" coordinates when both axes run 0…1 across the photo — that is what the
// corner editor and the detector exchange, so neither cares about the photo's pixel size.

export interface Point {
  x: number
  y: number
}

// Always in this order: top-left, top-right, bottom-right, bottom-left.
export type Quad = [Point, Point, Point, Point]

export const CORNER_NAMES = ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'] as const

// A Magic card is 63 × 88 mm.
export const CARD_RATIO = 63 / 88

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export function clampPoint(point: Point): Point {
  return { x: clamp01(point.x), y: clamp01(point.y) }
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

// The starting proposal when the card could not be found: a card-shaped rectangle in the middle,
// about where the on-screen outline asked the user to put the card.
export function defaultQuad(width: number, height: number): Quad {
  let cardHeight = 0.8 * height
  let cardWidth = cardHeight * CARD_RATIO
  if (cardWidth > 0.9 * width) {
    cardWidth = 0.9 * width
    cardHeight = cardWidth / CARD_RATIO
  }
  const left = (width - cardWidth) / 2 / width
  const top = (height - cardHeight) / 2 / height
  const right = 1 - left
  const bottom = 1 - top
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ]
}

// Twice the signed area; positive when the corners run clockwise on screen (y pointing down).
function signedArea2(quad: Quad): number {
  return quad.reduce((sum, point, index) => {
    const next = quad[(index + 1) % 4]
    return sum + (point.x * next.y - next.x * point.y)
  }, 0)
}

export function quadArea(quad: Quad): number {
  return Math.abs(signedArea2(quad)) / 2
}

// A quad that folds over itself or has a corner pushed inside cannot be straightened into a card.
export function isConvex(quad: Quad): boolean {
  let sign = 0
  for (let index = 0; index < 4; index += 1) {
    const a = quad[index]
    const b = quad[(index + 1) % 4]
    const c = quad[(index + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 1e-9) return false
    if (sign === 0) sign = Math.sign(cross)
    else if (Math.sign(cross) !== sign) return false
  }
  return true
}

// How large the straightened picture should be, from a quad given in pixels: as wide and as tall
// as the longest opposite sides, so no detail of the photo is thrown away. When the result is
// within 12% of a card's proportions (either way up) it is snapped to them exactly — that is what
// undoes the foreshortening of a photo taken at an angle.
export function outputSize(quad: Quad): { width: number; height: number } {
  const width = Math.max(distance(quad[0], quad[1]), distance(quad[3], quad[2]))
  const height = Math.max(distance(quad[0], quad[3]), distance(quad[1], quad[2]))
  const ratio = width / height
  for (const target of [CARD_RATIO, 1 / CARD_RATIO]) {
    if (Math.abs(ratio - target) / target <= 0.12) {
      // Keep the longer side as measured and derive the other from it.
      return target < 1
        ? { width: Math.round(height * target), height: Math.round(height) }
        : { width: Math.round(width), height: Math.round(width / target) }
    }
  }
  return { width: Math.round(width), height: Math.round(height) }
}

// The 3×3 matrix (row-major, last entry 1) that maps each `from` corner onto the matching `to`
// corner. Solved as the usual 8-equation linear system; null when the corners are degenerate.
export function homography(from: Quad, to: Quad): number[] | null {
  const rows: number[][] = []
  for (let index = 0; index < 4; index += 1) {
    const { x, y } = from[index]
    const { x: u, y: v } = to[index]
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  // Gaussian elimination with partial pivoting on the 8×9 augmented matrix.
  for (let column = 0; column < 8; column += 1) {
    let pivot = column
    for (let row = column + 1; row < 8; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row
    }
    if (Math.abs(rows[pivot][column]) < 1e-12) return null
    ;[rows[column], rows[pivot]] = [rows[pivot], rows[column]]
    for (let row = 0; row < 8; row += 1) {
      if (row === column) continue
      const factor = rows[row][column] / rows[column][column]
      if (factor === 0) continue
      for (let k = column; k < 9; k += 1) rows[row][k] -= factor * rows[column][k]
    }
  }
  return [...rows.map((row, index) => row[8] / row[index]), 1]
}

export function applyHomography(matrix: number[], point: Point): Point {
  const w = matrix[6] * point.x + matrix[7] * point.y + matrix[8]
  return {
    x: (matrix[0] * point.x + matrix[1] * point.y + matrix[2]) / w,
    y: (matrix[3] * point.x + matrix[4] * point.y + matrix[5]) / w,
  }
}

export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

// Cuts the quad (in source pixels) out of `source` and flattens it into a width × height picture.
// Walks the output and looks each pixel up in the source (bilinear), so there are no holes.
export function warpPixels(source: Pixels, quad: Quad, width: number, height: number): Pixels | null {
  const rectangle: Quad = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]
  const matrix = homography(rectangle, quad)
  if (!matrix) return null
  const [a, b, c, d, e, f, g, h, i] = matrix
  const out = new Uint8ClampedArray(width * height * 4)
  const maxX = source.width - 1
  const maxY = source.height - 1
  const src = source.data
  for (let y = 0; y < height; y += 1) {
    const py = y + 0.5
    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5
      const w = g * px + h * py + i
      const sx = Math.min(maxX, Math.max(0, (a * px + b * py + c) / w - 0.5))
      const sy = Math.min(maxY, Math.max(0, (d * px + e * py + f) / w - 0.5))
      const x0 = Math.floor(sx)
      const y0 = Math.floor(sy)
      const x1 = Math.min(maxX, x0 + 1)
      const y1 = Math.min(maxY, y0 + 1)
      const fx = sx - x0
      const fy = sy - y0
      const i00 = (y0 * source.width + x0) * 4
      const i10 = (y0 * source.width + x1) * 4
      const i01 = (y1 * source.width + x0) * 4
      const i11 = (y1 * source.width + x1) * 4
      const o = (y * width + x) * 4
      for (let channel = 0; channel < 3; channel += 1) {
        const top = src[i00 + channel] * (1 - fx) + src[i10 + channel] * fx
        const bottom = src[i01 + channel] * (1 - fx) + src[i11 + channel] * fx
        out[o + channel] = top * (1 - fy) + bottom * fy
      }
      out[o + 3] = 255
    }
  }
  return { data: out, width, height }
}
