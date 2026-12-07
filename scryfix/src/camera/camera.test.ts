import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { capturePhoto, closeCamera, describeCameraError, fitUnderLimit, isCameraSupported, openRearCamera } from './camera'

const TAKEN_AT = new Date('2026-12-07T19:45:03Z')

function fakeStream(): MediaStream {
  const track = { stop: vi.fn() }
  return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream
}

function fakeVideo(width = 1920, height = 1080): HTMLVideoElement {
  return { videoWidth: width, videoHeight: height } as HTMLVideoElement
}

// jsdom has no canvas: every canvas "encodes" to a JPEG whose size is its pixel count.
const drawImage = vi.fn()
function stubCanvas(bytesPerPixel = 1) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
    callback(new Blob([new Uint8Array(this.width * this.height * bytesPerPixel)], { type: 'image/jpeg' }))
  })
}

beforeEach(() => {
  drawImage.mockReset()
  stubCanvas()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('isCameraSupported', () => {
  it('follows whether the browser can open a camera', () => {
    expect(isCameraSupported()).toBe(false)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } })
    expect(isCameraSupported()).toBe(true)
  })
})

describe('openRearCamera', () => {
  it('asks for the rear camera at the largest size the device has, without audio', async () => {
    const getUserMedia = vi.fn().mockResolvedValue('stream')
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })

    expect(await openRearCamera()).toBe('stream')
    const constraints = getUserMedia.mock.calls[0][0]
    expect(constraints.audio).toBe(false)
    expect(constraints.video.facingMode).toEqual({ ideal: 'environment' })
    expect(constraints.video.width.ideal).toBeGreaterThanOrEqual(3840)
  })
})

describe('closeCamera', () => {
  it('stops every track, so the camera light goes off', () => {
    const stream = fakeStream()
    closeCamera(stream)
    expect(stream.getTracks()[0].stop).toHaveBeenCalled()
  })
})

describe('describeCameraError', () => {
  it('tells a refusal from a camera that cannot be opened', () => {
    expect(describeCameraError({ name: 'NotAllowedError' })).toBe('denied')
    expect(describeCameraError({ name: 'SecurityError' })).toBe('denied')
    expect(describeCameraError({ name: 'NotFoundError' })).toBe('unavailable')
    expect(describeCameraError(null)).toBe('unavailable')
  })
})

describe('capturePhoto', () => {
  it('takes a still at the largest size the sensor offers when the browser can', async () => {
    const still = new Blob([new Uint8Array(500)], { type: 'image/jpeg' })
    const takePhoto = vi.fn().mockResolvedValue(still)
    vi.stubGlobal(
      'ImageCapture',
      class {
        getPhotoCapabilities = () => Promise.resolve({ imageWidth: { max: 8000 }, imageHeight: { max: 6000 } })
        takePhoto = takePhoto
      },
    )

    const file = await capturePhoto(fakeStream(), fakeVideo(), TAKEN_AT)

    expect(takePhoto).toHaveBeenCalledWith({ imageWidth: 8000, imageHeight: 6000 })
    expect(file.size).toBe(500)
    expect(file.name).toBe('photo-20261207-194503.jpg')
    expect(file.type).toBe('image/jpeg')
    expect(drawImage).not.toHaveBeenCalled()
  })

  it('still takes the photo when the sensor sizes cannot be read', async () => {
    const takePhoto = vi.fn().mockResolvedValue(new Blob(['x'], { type: 'image/png' }))
    vi.stubGlobal(
      'ImageCapture',
      class {
        getPhotoCapabilities = () => Promise.reject(new Error('unsupported'))
        takePhoto = takePhoto
      },
    )

    const file = await capturePhoto(fakeStream(), fakeVideo(), TAKEN_AT)

    expect(takePhoto).toHaveBeenCalledWith({})
    expect(file.name).toBe('photo-20261207-194503.png')
  })

  it('falls back to the video frame, at the video’s full size, without ImageCapture', async () => {
    const video = fakeVideo(1920, 1080)
    const file = await capturePhoto(fakeStream(), video, TAKEN_AT)

    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1920, 1080)
    expect(file.size).toBe(1920 * 1080)
    expect(file.type).toBe('image/jpeg')
  })

  it('falls back to the video frame when the device refuses the still', async () => {
    vi.stubGlobal(
      'ImageCapture',
      class {
        getPhotoCapabilities = () => Promise.resolve({})
        takePhoto = () => Promise.reject(new Error('refused'))
      },
    )
    const file = await capturePhoto(fakeStream(), fakeVideo(640, 480), TAKEN_AT)
    expect(file.size).toBe(640 * 480)
  })

  it('fails when the camera has not produced a picture yet', async () => {
    await expect(capturePhoto(fakeStream(), fakeVideo(0, 0), TAKEN_AT)).rejects.toThrow('not ready')
  })
})

describe('fitUnderLimit', () => {
  it('leaves a photo that already fits untouched', async () => {
    const photo = new Blob([new Uint8Array(100)])
    expect(await fitUnderLimit(photo, 100)).toBe(photo)
  })

  it('re-encodes an oversized photo smaller until it fits, keeping its proportions', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 1000, height: 500, close }))
    const photo = new Blob([new Uint8Array(1000 * 500)])

    const fitted = await fitUnderLimit(photo, 250_000)

    expect(fitted.size).toBeLessThanOrEqual(250_000)
    // 0.8 → 320 000 (too big), 0.64 → 204 800: two passes, no more.
    expect(drawImage).toHaveBeenCalledTimes(2)
    expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), 0, 0, 640, 320)
    expect(close).toHaveBeenCalled()
  })
})
