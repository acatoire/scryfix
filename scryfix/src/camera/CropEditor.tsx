import { useEffect, useRef, useState } from 'react'
import { CORNER_NAMES, clampPoint, defaultQuad, isConvex, type Point, type Quad } from './geometry'
import { proposeCorners, straightenPhoto } from './straighten'

interface CropEditorProps {
  photo: File
  url: string
  // The straightened, cropped photo.
  onCropped: (file: File) => void
  // The user would rather keep the photo as shot.
  onKeepWhole: () => void
  onRetake: () => void
}

// One press of an arrow moves the corner by this fraction of the photo — about two pixels of a
// 1000-pixel preview, fine enough to sit exactly on a card's corner.
const NUDGE = 0.002
const HOLD_DELAY_MS = 350
const HOLD_INTERVAL_MS = 60
const LOUPE_SIZE = 112
const LOUPE_ZOOM = 4

const ARROWS = [
  { label: 'Move corner up', glyph: '↑', dx: 0, dy: -1, area: 'up' },
  { label: 'Move corner left', glyph: '←', dx: -1, dy: 0, area: 'left' },
  { label: 'Move corner right', glyph: '→', dx: 1, dy: 0, area: 'right' },
  { label: 'Move corner down', glyph: '↓', dx: 0, dy: 1, area: 'down' },
] as const

const ARROW_KEYS: Record<string, { dx: number; dy: number }> = {
  ArrowUp: { dx: 0, dy: -1 },
  ArrowDown: { dx: 0, dy: 1 },
  ArrowLeft: { dx: -1, dy: 0 },
  ArrowRight: { dx: 1, dy: 0 },
}

// Places the four corners of the card on the photo: a proposal found automatically, then adjusted
// by dragging a corner or — a fingertip hides what it points at — with the arrows, watching the
// magnified view of the selected corner.
function CropEditor({ photo, url, onCropped, onKeepWhole, onRetake }: CropEditorProps) {
  // `undefined` while the photo is being analysed, `null` when no card was found in it.
  const [proposal, setProposal] = useState<Quad | null | undefined>(undefined)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const [moved, setMoved] = useState<Quad | null>(null)
  const [selected, setSelected] = useState(0)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let cancelled = false
    void proposeCorners(photo).then((quad) => {
      if (!cancelled) setProposal(quad)
    })
    return () => {
      cancelled = true
    }
  }, [photo])

  useEffect(
    () => () => {
      if (holdTimer.current) clearTimeout(holdTimer.current)
    },
    [],
  )

  const ready = proposal !== undefined && natural !== null
  // Where the corners start, before the user touches any.
  const initial: Quad | null = !ready ? null : (proposal ?? defaultQuad(natural.width, natural.height))
  const corners: Quad | null = moved ?? initial

  // From the previous state, not from this render's: a held arrow fires faster than React renders.
  function moveCorner(index: number, to: (current: Point) => Point) {
    if (!initial) return
    setMoved((previous) => {
      const next = [...(previous ?? initial)] as Quad
      next[index] = clampPoint(to(next[index]))
      return next
    })
    setError(null)
  }

  // A held arrow keeps calling this from a timer: it must act on the corner selected *now*.
  const nudgeRef = useRef<(dx: number, dy: number) => void>(() => {})
  useEffect(() => {
    nudgeRef.current = (dx, dy) => moveCorner(selected, (point) => ({ x: point.x + dx * NUDGE, y: point.y + dy * NUDGE }))
  })

  function stopHold() {
    if (holdTimer.current) clearTimeout(holdTimer.current)
    holdTimer.current = null
  }

  function startHold(dx: number, dy: number) {
    stopHold()
    nudgeRef.current(dx, dy)
    const repeat = () => {
      nudgeRef.current(dx, dy)
      holdTimer.current = setTimeout(repeat, HOLD_INTERVAL_MS)
    }
    holdTimer.current = setTimeout(repeat, HOLD_DELAY_MS)
  }

  function pointFromPointer(event: React.PointerEvent): Point | null {
    const box = stageRef.current?.getBoundingClientRect()
    if (!box || box.width === 0 || box.height === 0) return null
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
  }

  async function handleCrop() {
    if (!corners) return
    if (!isConvex(corners)) {
      setError('The four corners must form a simple four-sided shape — one of them is crossed over or pushed inside.')
      return
    }
    setWorking(true)
    setError(null)
    // Let "Straightening…" reach the screen first: the pixel work that follows blocks the page.
    await new Promise((resolve) => setTimeout(resolve, 30))
    try {
      onCropped(await straightenPhoto(photo, corners))
    } catch {
      setError('The photo could not be straightened. Move the corners and try again, or keep the whole photo.')
    } finally {
      setWorking(false)
    }
  }

  const focus = corners?.[selected]
  const loupeImageWidth = LOUPE_SIZE * LOUPE_ZOOM
  const loupeImageHeight = natural ? (loupeImageWidth * natural.height) / natural.width : loupeImageWidth

  return (
    <div className="crop-editor">
      <p className="photo-capture-note">
        {!ready
          ? 'Looking for the card…'
          : proposal
            ? 'The card was found — check the four corners and adjust any that is off.'
            : 'The card could not be found automatically — put the four corners on it yourself.'}
      </p>

      <div className="crop-editor-stage" ref={stageRef}>
        <img
          src={url}
          alt="The photo to crop"
          draggable={false}
          onLoad={(event) =>
            setNatural({ width: event.currentTarget.naturalWidth || 3, height: event.currentTarget.naturalHeight || 4 })
          }
        />
        {corners && (
          <>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <polygon points={corners.map((corner) => `${corner.x * 100},${corner.y * 100}`).join(' ')} />
            </svg>
            {corners.map((corner, index) => (
              <button
                key={CORNER_NAMES[index]}
                type="button"
                className="crop-editor-handle"
                aria-label={`${CORNER_NAMES[index]} corner`}
                aria-pressed={selected === index}
                style={{ left: `${corner.x * 100}%`, top: `${corner.y * 100}%` }}
                onClick={() => setSelected(index)}
                onKeyDown={(event) => {
                  const step = ARROW_KEYS[event.key]
                  if (!step) return
                  event.preventDefault()
                  setSelected(index)
                  moveCorner(index, (point) => ({ x: point.x + step.dx * NUDGE, y: point.y + step.dy * NUDGE }))
                }}
                onPointerDown={(event) => {
                  setSelected(index)
                  event.currentTarget.setPointerCapture?.(event.pointerId)
                }}
                onPointerMove={(event) => {
                  if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) return
                  const point = pointFromPointer(event)
                  if (point) moveCorner(index, () => point)
                }}
              />
            ))}
          </>
        )}
      </div>

      {corners && focus && (
        <div className="crop-editor-fine">
          <div
            className="crop-editor-loupe"
            aria-hidden="true"
            style={{
              backgroundImage: `url("${url}")`,
              backgroundSize: `${loupeImageWidth}px ${loupeImageHeight}px`,
              backgroundPosition: `${LOUPE_SIZE / 2 - focus.x * loupeImageWidth}px ${LOUPE_SIZE / 2 - focus.y * loupeImageHeight}px`,
            }}
          />
          <div className="crop-editor-nudge">
            <label>
              Corner
              <select value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
                {CORNER_NAMES.map((name, index) => (
                  <option key={name} value={index}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <div className="crop-editor-arrows">
              {ARROWS.map((arrow) => (
                <button
                  key={arrow.area}
                  type="button"
                  aria-label={arrow.label}
                  data-area={arrow.area}
                  onPointerDown={() => startHold(arrow.dx, arrow.dy)}
                  onPointerUp={stopHold}
                  onPointerLeave={stopHold}
                  onPointerCancel={stopHold}
                  // A keyboard "click" has no pointer press before it; a real one was already handled.
                  onClick={(event) => {
                    if (event.detail === 0) nudgeRef.current(arrow.dx, arrow.dy)
                  }}
                >
                  {arrow.glyph}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {error && (
        <p className="wizard-error" role="alert">
          {error}
        </p>
      )}

      <div className="photo-capture-actions">
        <button type="button" onClick={onRetake} disabled={working}>
          Retake
        </button>
        <button type="button" onClick={onKeepWhole} disabled={working}>
          Keep the whole photo
        </button>
        <button type="button" className="photo-capture-primary" disabled={!corners || working} onClick={() => void handleCrop()}>
          {working ? 'Straightening…' : 'Crop and straighten'}
        </button>
      </div>
    </div>
  )
}

export default CropEditor
