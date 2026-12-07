import { afterEach, describe, expect, it, vi } from 'vitest'
import { bubbleOffset, isLevel, requestOrientationAccess, tiltDegrees } from './level'

describe('tiltDegrees', () => {
  it('is 0 when the phone lies flat', () => {
    expect(tiltDegrees(0, 0)).toBeCloseTo(0)
  })

  it('is the lean angle when the phone tips on one axis, either way', () => {
    expect(tiltDegrees(10, 0)).toBeCloseTo(10)
    expect(tiltDegrees(0, -25)).toBeCloseTo(25)
  })

  it('combines both axes into one angle larger than either', () => {
    const tilt = tiltDegrees(10, 10)
    expect(tilt).toBeGreaterThan(10)
    expect(tilt).toBeLessThan(20)
  })

  it('is 90 for a phone held upright', () => {
    expect(tiltDegrees(90, 0)).toBeCloseTo(90)
  })
})

describe('isLevel', () => {
  it('accepts a phone within the tolerance and refuses one beyond it', () => {
    expect(isLevel(0, 0)).toBe(true)
    expect(isLevel(2, -2)).toBe(true)
    expect(isLevel(4, 0)).toBe(false)
    expect(isLevel(0, -6)).toBe(false)
  })
})

describe('bubbleOffset', () => {
  it('is centred when flat, follows the tilt, and stops at the edge of the ring', () => {
    expect(bubbleOffset(0, 0)).toEqual({ x: 0, y: 0 })
    expect(bubbleOffset(10, -10)).toEqual({ x: -0.5, y: 0.5 })
    expect(bubbleOffset(80, -80)).toEqual({ x: -1, y: 1 })
  })
})

describe('requestOrientationAccess', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is false when the browser has no orientation sensor API', async () => {
    vi.stubGlobal('DeviceOrientationEvent', undefined)
    expect(await requestOrientationAccess()).toBe(false)
  })

  it('is true without asking where no permission prompt exists', async () => {
    vi.stubGlobal('DeviceOrientationEvent', class {})
    expect(await requestOrientationAccess()).toBe(true)
  })

  it.each([
    ['granted', true],
    ['denied', false],
  ])('asks on iOS and reports "%s" as %s', async (answer, expected) => {
    const requestPermission = vi.fn().mockResolvedValue(answer)
    vi.stubGlobal('DeviceOrientationEvent', Object.assign(class {}, { requestPermission }))
    expect(await requestOrientationAccess()).toBe(expected)
    expect(requestPermission).toHaveBeenCalledTimes(1)
  })

  it('is false when the prompt itself fails', async () => {
    const requestPermission = vi.fn().mockRejectedValue(new Error('not from a tap'))
    vi.stubGlobal('DeviceOrientationEvent', Object.assign(class {}, { requestPermission }))
    expect(await requestOrientationAccess()).toBe(false)
  })
})
