import { useEffect, useRef, useState } from 'react'
import CropEditor from './CropEditor'
import { capturePhoto, closeCamera, describeCameraError, isCameraSupported, openRearCamera } from './camera'
import { bubbleOffset, isLevel, requestOrientationAccess } from './level'
import './PhotoCapture.css'

interface PhotoCaptureProps {
  // The photo the user kept. It goes through the same checks as an uploaded file.
  onCapture: (file: File) => void
  onClose: () => void
}

type Stage = 'tips' | 'live' | 'crop' | 'review'

const CAMERA_ERRORS = {
  denied: 'The browser was not allowed to use the camera. Allow it in the site settings, or use your camera app below.',
  unavailable: 'No camera could be opened here. Use your camera app below instead.',
}

// A full-screen photo page for the wizard's image steps: how to shoot a card, then a live view with
// a card-shaped frame and a spirit level, then the four corners of the card to crop and straighten
// it, then a look at the result before keeping it.
// It is an overlay rather than a route on purpose — the wizard's answers live in memory, and
// navigating away would lose them.
function PhotoCapture({ onCapture, onClose }: PhotoCaptureProps) {
  const [stage, setStage] = useState<Stage>('tips')
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [opening, setOpening] = useState(false)
  const [shooting, setShooting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [orientation, setOrientation] = useState<{ beta: number; gamma: number } | null>(null)
  // `shot` is the photo as taken; `photo` is what will be handed over (cropped, or the same).
  const [shot, setShot] = useState<{ file: File; url: string } | null>(null)
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  // Mirrors `stream` for the unmount cleanup, which must not re-run every time the state changes.
  const streamRef = useRef<MediaStream | null>(null)
  const urlsRef = useRef(new Set<string>())

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    // The set itself never changes, only its contents — safe to hold on to for the cleanup.
    const urls = urlsRef.current
    return () => {
      // The camera light must go off with the page, however it was closed.
      if (streamRef.current) closeCamera(streamRef.current)
      for (const url of urls) URL.revokeObjectURL(url)
      opener?.focus()
    }
  }, [])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  useEffect(() => {
    const video = videoRef.current
    if (stage !== 'live' || !video || !stream) return
    video.srcObject = stream
    // Autoplay can be refused; the picture then starts on the first tap, nothing to report.
    video.play().catch(() => {})
  }, [stage, stream])

  useEffect(() => {
    if (stage !== 'live') return
    function handleOrientation(event: DeviceOrientationEvent) {
      // A device without the sensor fires one event with nulls, or none at all.
      if (event.beta === null || event.gamma === null) return
      setOrientation({ beta: event.beta, gamma: event.gamma })
    }
    window.addEventListener('deviceorientation', handleOrientation)
    return () => window.removeEventListener('deviceorientation', handleOrientation)
  }, [stage])

  async function handleOpenCamera() {
    setOpening(true)
    setError(null)
    // First, while still inside the tap: iOS only shows its motion-sensor prompt from one.
    await requestOrientationAccess()
    try {
      const opened = await openRearCamera()
      streamRef.current = opened
      setStream(opened)
      setStage('live')
    } catch (err) {
      setError(CAMERA_ERRORS[describeCameraError(err)])
    } finally {
      setOpening(false)
    }
  }

  function preview(file: File): { file: File; url: string } {
    const url = URL.createObjectURL(file)
    urlsRef.current.add(url)
    return { file, url }
  }

  function release(item: { url: string } | null) {
    if (!item) return
    URL.revokeObjectURL(item.url)
    urlsRef.current.delete(item.url)
  }

  // Every photo — shot here or with the camera app — goes to the corner editor first.
  function handlePhoto(file: File) {
    release(shot)
    if (photo !== shot) release(photo)
    setPhoto(null)
    setShot(preview(file))
    setStage('crop')
  }

  async function handleShoot() {
    if (!stream || !videoRef.current) return
    setShooting(true)
    setError(null)
    try {
      handlePhoto(await capturePhoto(stream, videoRef.current))
    } catch {
      setError('The photo could not be taken. Try again.')
    } finally {
      setShooting(false)
    }
  }

  function handleRetake() {
    release(shot)
    if (photo !== shot) release(photo)
    setShot(null)
    setPhoto(null)
    // A photo from the camera app has no live view to go back to.
    setStage(stream ? 'live' : 'tips')
  }

  function handleAdjust() {
    if (photo !== shot) release(photo)
    setPhoto(null)
    setStage('crop')
  }

  const level = orientation ? isLevel(orientation.beta, orientation.gamma) : null
  const bubble = orientation ? bubbleOffset(orientation.beta, orientation.gamma) : null

  const cameraAppInput = (
    <label className="wizard-file-button">
      Use my camera app instead
      <input
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(event) => {
          const [file] = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (file) handlePhoto(file)
        }}
      />
    </label>
  )

  return (
    <div className="photo-capture" role="dialog" aria-modal="true" aria-label="Take a photo of the card">
      <div className="photo-capture-bar">
        <strong>Take a photo of the card</strong>
        <button ref={closeButtonRef} type="button" onClick={onClose}>
          Close
        </button>
      </div>

      {stage === 'tips' && (
        <div className="photo-capture-tips">
          <p>A sharp, flat, evenly lit photo is what makes a report usable. Before you shoot:</p>
          <ol>
            <li>
              <strong>Bare card, plain background.</strong> Take the card out of its sleeve and lay it on a flat, plain
              surface that contrasts with its border.
            </li>
            <li>
              <strong>Bright, even light — no flash.</strong> Daylight near a window is ideal. Move until no
              reflection crosses the card.
            </li>
            <li>
              <strong>Phone flat above the card.</strong> The level on the next screen turns green when the phone is
              parallel to the table.
            </li>
            <li>
              <strong>Fill the frame.</strong> Bring the card as close as the outline allows, all four corners inside,
              and let the camera focus before you shoot.
            </li>
            <li>
              <strong>Steady hands, or no hands.</strong> A phone stand or a card-scanning rig keeps the phone still
              and parallel — worth it if you photograph more than a few cards.
            </li>
          </ol>
          {error && (
            <p className="wizard-error" role="alert">
              {error}
            </p>
          )}
          <div className="photo-capture-actions">
            {isCameraSupported() && (
              <button
                type="button"
                className="photo-capture-primary"
                disabled={opening}
                onClick={() => void handleOpenCamera()}
              >
                {opening ? 'Opening…' : 'Open the camera'}
              </button>
            )}
            {cameraAppInput}
          </div>
          <p className="photo-capture-note">
            The photo is taken at the highest resolution your browser can get from the camera. Your phone's own camera
            app sometimes does better still — the second button uses it.
          </p>
        </div>
      )}

      {stage === 'live' && (
        <div className="photo-capture-live">
          <div className="photo-capture-viewfinder">
            <video ref={videoRef} playsInline muted aria-label="Camera preview" />
            <div className="photo-capture-frame" aria-hidden="true" />
          </div>
          <div className="photo-capture-controls">
            {bubble ? (
              <div className="photo-capture-level" data-level={level ? 'yes' : 'no'}>
                <div className="photo-capture-level-ring" aria-hidden="true">
                  <div
                    className="photo-capture-level-bubble"
                    style={{ transform: `translate(${bubble.x * 100}%, ${bubble.y * 100}%)` }}
                  />
                </div>
                <span role="status">{level ? 'Flat — hold still' : 'Tilt the phone until it is flat'}</span>
              </div>
            ) : (
              <span className="photo-capture-note">No level on this device — keep the phone parallel to the card.</span>
            )}
            {error && (
              <p className="wizard-error" role="alert">
                {error}
              </p>
            )}
            <button
              type="button"
              className="photo-capture-primary"
              disabled={shooting}
              onClick={() => void handleShoot()}
            >
              {shooting ? 'Taking…' : 'Take the photo'}
            </button>
          </div>
        </div>
      )}

      {stage === 'crop' && shot && (
        <CropEditor
          key={shot.url}
          photo={shot.file}
          url={shot.url}
          onRetake={handleRetake}
          onKeepWhole={() => {
            setPhoto(shot)
            setStage('review')
          }}
          onCropped={(file) => {
            setPhoto(preview(file))
            setStage('review')
          }}
        />
      )}

      {stage === 'review' && photo && (
        <div className="photo-capture-review">
          <img src={photo.url} alt="The photo that will be added" />
          <p className="photo-capture-note">Zoom in: the text must be readable and no reflection may cross the card.</p>
          <div className="photo-capture-actions">
            <button type="button" onClick={handleRetake}>
              Retake
            </button>
            <button type="button" onClick={handleAdjust}>
              Adjust the corners
            </button>
            <button type="button" className="photo-capture-primary" onClick={() => onCapture(photo.file)}>
              Use this photo
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default PhotoCapture
