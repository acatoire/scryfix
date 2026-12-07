// A first guess at where the card is in a photo, so the user starts from corners that are nearly
// right instead of from nothing. Deliberately simple — no computer-vision library:
//
//   1. the background is whatever colour the photo's edges are (the tips ask for a plain surface);
//   2. everything that differs enough from it is "not background";
//   3. the largest connected blob of that is the card;
//   4. its four corners are the blob's extreme points along the two diagonals.
//
// It is a proposal, never a decision: the user always sees and can move the corners, and when the
// guess looks wrong (blob too small, too big, or not card-like) there is no guess at all.
// Meant to run on a small copy of the photo (a few hundred pixels across).

import { isConvex, quadArea, type Pixels, type Point, type Quad } from './geometry'

const MIN_AREA_FRACTION = 0.08
const MAX_AREA_FRACTION = 0.92
// The blob must fill most of the quad drawn through its corners, or it is not a quadrilateral.
const MIN_FILL = 0.7
// Below this colour distance (out of 765) nothing is told apart from the background.
const MIN_THRESHOLD = 36

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function borderColour({ data, width, height }: Pixels): [number, number, number] {
  const ring = Math.max(1, Math.round(Math.min(width, height) * 0.04))
  const channels: [number[], number[], number[]] = [[], [], []]
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x >= ring && x < width - ring && y >= ring && y < height - ring) continue
      const index = (y * width + x) * 4
      channels[0].push(data[index])
      channels[1].push(data[index + 1])
      channels[2].push(data[index + 2])
    }
  }
  return [median(channels[0]), median(channels[1]), median(channels[2])]
}

// Otsu's method: the cut that best separates a histogram into two groups.
function otsuThreshold(histogram: Uint32Array, total: number): number {
  let sumAll = 0
  for (let value = 0; value < histogram.length; value += 1) sumAll += value * histogram[value]
  let sumBelow = 0
  let countBelow = 0
  let best = 0
  let bestVariance = -1
  for (let value = 0; value < histogram.length; value += 1) {
    countBelow += histogram[value]
    if (countBelow === 0) continue
    const countAbove = total - countBelow
    if (countAbove === 0) break
    sumBelow += value * histogram[value]
    const meanBelow = sumBelow / countBelow
    const meanAbove = (sumAll - sumBelow) / countAbove
    const variance = countBelow * countAbove * (meanBelow - meanAbove) ** 2
    if (variance > bestVariance) {
      bestVariance = variance
      best = value
    }
  }
  return best
}

export function detectCard(image: Pixels): Quad | null {
  const { data, width, height } = image
  const total = width * height
  if (total === 0) return null
  const [red, green, blue] = borderColour(image)

  const distances = new Uint16Array(total)
  const histogram = new Uint32Array(766)
  for (let pixel = 0; pixel < total; pixel += 1) {
    const index = pixel * 4
    const d = Math.abs(data[index] - red) + Math.abs(data[index + 1] - green) + Math.abs(data[index + 2] - blue)
    distances[pixel] = d
    histogram[d] += 1
  }
  const threshold = Math.max(MIN_THRESHOLD, otsuThreshold(histogram, total))

  // Largest 4-connected blob above the threshold. `labels`: 0 = unvisited, then one id per blob.
  const labels = new Int32Array(total)
  const stack = new Int32Array(total)
  let bestLabel = 0
  let bestSize = 0
  let nextLabel = 0
  for (let start = 0; start < total; start += 1) {
    if (labels[start] !== 0 || distances[start] <= threshold) continue
    nextLabel += 1
    let size = 0
    let top = 0
    stack[top++] = start
    labels[start] = nextLabel
    while (top > 0) {
      const pixel = stack[--top]
      size += 1
      const x = pixel % width
      const neighbours = [
        x > 0 ? pixel - 1 : -1,
        x < width - 1 ? pixel + 1 : -1,
        pixel - width,
        pixel + width,
      ]
      for (const neighbour of neighbours) {
        if (neighbour < 0 || neighbour >= total) continue
        if (labels[neighbour] !== 0 || distances[neighbour] <= threshold) continue
        labels[neighbour] = nextLabel
        stack[top++] = neighbour
      }
    }
    if (size > bestSize) {
      bestSize = size
      bestLabel = nextLabel
    }
  }
  if (bestSize < MIN_AREA_FRACTION * total || bestSize > MAX_AREA_FRACTION * total) return null

  // Extreme points along the diagonals: x+y smallest is the top-left corner, largest the
  // bottom-right; x−y largest is the top-right, smallest the bottom-left.
  let topLeft = { x: 0, y: 0, score: Infinity }
  let bottomRight = { x: 0, y: 0, score: -Infinity }
  let topRight = { x: 0, y: 0, score: -Infinity }
  let bottomLeft = { x: 0, y: 0, score: Infinity }
  for (let pixel = 0; pixel < total; pixel += 1) {
    if (labels[pixel] !== bestLabel) continue
    const x = pixel % width
    const y = (pixel - x) / width
    if (x + y < topLeft.score) topLeft = { x, y, score: x + y }
    if (x + y > bottomRight.score) bottomRight = { x, y, score: x + y }
    if (x - y > topRight.score) topRight = { x, y, score: x - y }
    if (x - y < bottomLeft.score) bottomLeft = { x, y, score: x - y }
  }
  // Pixel centres for the near sides, far edges for the far sides, then normalized.
  const normalize = (point: { x: number; y: number }, dx: number, dy: number): Point => ({
    x: (point.x + dx) / width,
    y: (point.y + dy) / height,
  })
  const quad: Quad = [normalize(topLeft, 0, 0), normalize(topRight, 1, 0), normalize(bottomRight, 1, 1), normalize(bottomLeft, 0, 1)]

  if (!isConvex(quad)) return null
  const fill = bestSize / total / quadArea(quad)
  if (fill < MIN_FILL) return null
  return quad
}
