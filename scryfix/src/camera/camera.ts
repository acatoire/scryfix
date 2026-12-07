// The only place that talks to the device camera. Two things matter here:
//
// - **Resolution.** A video frame is the camera's *preview* stream (often 1080p). Where the browser
//   has `ImageCapture` (Chrome on Android), `takePhoto()` asks the sensor for a real still at the
//   largest size it offers. Elsewhere (Safari on iOS, Firefox) the best available is a frame of
//   the video, so the video itself is requested as large as the device will give.
// - **Size.** Whatever is accepted is committed to the reports repo for good, and the wizard
//   refuses anything over MAX_ATTACHMENT_BYTES — a 50-megapixel still can exceed it, so an
//   oversized photo is re-encoded smaller rather than rejected after the user took it.

import { MAX_ATTACHMENT_BYTES } from '../report/attachmentRules'

export function isCameraSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'
}

// `ideal`, not `exact`: every device answers with the closest it has. The numbers are deliberately
// larger than any phone's video mode, which is how "the biggest you have" is spelled.
export function openRearCamera(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } },
  })
}

export function closeCamera(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}

export type CameraFailure = 'denied' | 'unavailable'

// A refusal and a missing camera call for different words on screen.
export function describeCameraError(err: unknown): CameraFailure {
  const name = typeof err === 'object' && err !== null ? (err as { name?: unknown }).name : null
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable'
}

interface StillCamera {
  getPhotoCapabilities(): Promise<{ imageWidth?: { max?: number }; imageHeight?: { max?: number } }>
  takePhoto(settings?: { imageWidth?: number; imageHeight?: number }): Promise<Blob>
}

type StillCameraConstructor = new (track: MediaStreamTrack) => StillCamera

function stillCameraFor(stream: MediaStream): StillCamera | null {
  const ImageCapture = (globalThis as { ImageCapture?: StillCameraConstructor }).ImageCapture
  const [track] = stream.getVideoTracks()
  if (!ImageCapture || !track) return null
  try {
    return new ImageCapture(track)
  } catch {
    return null
  }
}

async function takeFullResolutionStill(camera: StillCamera): Promise<Blob> {
  let settings: { imageWidth?: number; imageHeight?: number } = {}
  try {
    const capabilities = await camera.getPhotoCapabilities()
    const width = capabilities.imageWidth?.max
    const height = capabilities.imageHeight?.max
    if (width && height) settings = { imageWidth: width, imageHeight: height }
  } catch {
    // No capabilities to read: the camera's default still size it is.
  }
  return camera.takePhoto(settings)
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the photo.'))), 'image/jpeg', quality)
  })
}

function drawToCanvas(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not read the camera image.')
  context.drawImage(source, 0, 0, width, height)
  return canvas
}

function grabVideoFrame(video: HTMLVideoElement): Promise<Blob> {
  if (!video.videoWidth || !video.videoHeight) return Promise.reject(new Error('The camera is not ready yet.'))
  return canvasToJpeg(drawToCanvas(video, video.videoWidth, video.videoHeight), 0.95)
}

// Each pass keeps 80% of the width and height (about two thirds of the pixels) until it fits.
const SHRINK_STEP = 0.8
const MAX_SHRINK_PASSES = 8

export async function fitUnderLimit(photo: Blob, maxBytes = MAX_ATTACHMENT_BYTES): Promise<Blob> {
  if (photo.size <= maxBytes) return photo
  const bitmap = await createImageBitmap(photo)
  try {
    let scale = 1
    let result = photo
    for (let pass = 0; pass < MAX_SHRINK_PASSES && result.size > maxBytes; pass += 1) {
      scale *= SHRINK_STEP
      const canvas = drawToCanvas(bitmap, Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
      result = await canvasToJpeg(canvas, 0.9)
    }
    return result
  } finally {
    bitmap.close()
  }
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

// The name is only what the wizard lists; the committed file's extension comes from the content.
function toFile(photo: Blob, takenAt: Date): File {
  const stamp = takenAt.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  return new File([photo], `photo-${stamp}.${EXTENSIONS[photo.type] ?? 'jpg'}`, { type: photo.type || 'image/jpeg' })
}

// The sharpest still the device will give, falling back to the frame on screen.
export async function capturePhoto(stream: MediaStream, video: HTMLVideoElement, takenAt = new Date()): Promise<File> {
  let photo: Blob | null = null
  const still = stillCameraFor(stream)
  if (still) {
    try {
      photo = await takeFullResolutionStill(still)
    } catch {
      // Some devices advertise ImageCapture and then refuse the still: the video frame still works.
    }
  }
  photo ??= await grabVideoFrame(video)
  return toFile(await fitUnderLimit(photo), takenAt)
}
