import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { jpegFile } from '../test-utils/imageFixtures'
import CropEditor from './CropEditor'
import type { Quad } from './geometry'

const proposeCorners = vi.hoisted(() => vi.fn())
const straightenPhoto = vi.hoisted(() => vi.fn())
vi.mock('./straighten', () => ({ proposeCorners, straightenPhoto }))

const FOUND: Quad = [
  { x: 0.2, y: 0.1 },
  { x: 0.8, y: 0.1 },
  { x: 0.8, y: 0.9 },
  { x: 0.2, y: 0.9 },
]
const photo = jpegFile('photo.jpg')
const cropped = jpegFile('photo-cropped.jpg')

function handlers() {
  return { onCropped: vi.fn(), onKeepWhole: vi.fn(), onRetake: vi.fn() }
}

// Renders the editor and waits until the photo is "loaded" and the corners are on screen.
async function renderReady(props = handlers()) {
  render(<CropEditor photo={photo} url="blob:photo" {...props} />)
  fireEvent.load(screen.getByAltText('The photo to crop'))
  await screen.findByRole('button', { name: 'Top-left corner' })
  return props
}

function position(name: string) {
  const { left, top } = screen.getByRole('button', { name }).style
  return { left: parseFloat(left), top: parseFloat(top) }
}

beforeEach(() => {
  vi.clearAllMocks()
  proposeCorners.mockResolvedValue(FOUND)
  straightenPhoto.mockResolvedValue(cropped)
})

describe('CropEditor', () => {
  it('says it is looking for the card, then shows the corners it found', async () => {
    render(<CropEditor photo={photo} url="blob:photo" {...handlers()} />)
    expect(screen.getByText('Looking for the card…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Crop and straighten' })).toBeDisabled()

    fireEvent.load(screen.getByAltText('The photo to crop'))

    expect(await screen.findByText(/The card was found/)).toBeInTheDocument()
    expect(position('Top-left corner')).toEqual({ left: 20, top: 10 })
    expect(position('Bottom-right corner')).toEqual({ left: 80, top: 90 })
  })

  it('starts from a card-shaped rectangle in the middle when no card was found', async () => {
    proposeCorners.mockResolvedValue(null)
    await renderReady()

    expect(screen.getByText(/could not be found automatically/)).toBeInTheDocument()
    const topLeft = position('Top-left corner')
    const bottomRight = position('Bottom-right corner')
    expect(topLeft.left).toBeCloseTo(100 - bottomRight.left)
    expect(topLeft.top).toBeCloseTo(100 - bottomRight.top)
  })

  it('moves the selected corner one small step per press of an arrow', async () => {
    await renderReady()

    await userEvent.click(screen.getByRole('button', { name: 'Move corner right' }))
    await userEvent.click(screen.getByRole('button', { name: 'Move corner right' }))
    await userEvent.click(screen.getByRole('button', { name: 'Move corner down' }))

    const moved = position('Top-left corner')
    expect(moved.left).toBeCloseTo(20.4)
    expect(moved.top).toBeCloseTo(10.2)
    expect(position('Top-right corner')).toEqual({ left: 80, top: 10 })
  })

  it('keeps moving while an arrow is held, and stops when it is released', async () => {
    vi.useFakeTimers()
    try {
      render(<CropEditor photo={photo} url="blob:photo" {...handlers()} />)
      fireEvent.load(screen.getByAltText('The photo to crop'))
      await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Top-left corner' })).toBeInTheDocument())
      const left = screen.getByRole('button', { name: 'Move corner left' })

      fireEvent.pointerDown(left)
      await vi.advanceTimersByTimeAsync(350 + 60 * 3 + 10)
      fireEvent.pointerUp(left)
      const afterHold = position('Top-left corner').left
      await vi.advanceTimersByTimeAsync(500)

      // One step on press, then one per repeat: at least four in all, and none after release.
      expect(afterHold).toBeLessThanOrEqual(20 - 0.2 * 4 + 0.001)
      expect(position('Top-left corner').left).toBe(afterHold)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lets another corner be chosen from the list or by tapping it', async () => {
    await renderReady()

    await userEvent.selectOptions(screen.getByLabelText('Corner'), 'Bottom-right')
    await userEvent.click(screen.getByRole('button', { name: 'Move corner up' }))
    expect(position('Bottom-right corner').top).toBeCloseTo(89.8)

    await userEvent.click(screen.getByRole('button', { name: 'Top-right corner' }))
    expect(screen.getByRole('button', { name: 'Top-right corner' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Corner')).toHaveValue('1')
  })

  it('moves a focused corner with the keyboard arrows', async () => {
    await renderReady()
    const corner = screen.getByRole('button', { name: 'Bottom-left corner' })

    fireEvent.keyDown(corner, { key: 'ArrowLeft' })
    fireEvent.keyDown(corner, { key: 'a' })

    expect(position('Bottom-left corner').left).toBeCloseTo(19.8)
    expect(corner).toHaveAttribute('aria-pressed', 'true')
  })

  it('follows a finger dragging a corner, and never leaves the photo', async () => {
    await renderReady()
    const stage = screen.getByAltText('The photo to crop').parentElement!
    stage.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 400 }) as DOMRect
    const corner = screen.getByRole('button', { name: 'Top-right corner' })
    let captured = false
    corner.setPointerCapture = () => {
      captured = true
    }
    corner.hasPointerCapture = () => captured

    // Moving over a corner without pressing does nothing.
    fireEvent.pointerMove(corner, { clientX: 150, clientY: 150, pointerId: 1 })
    expect(position('Top-right corner')).toEqual({ left: 80, top: 10 })

    fireEvent.pointerDown(corner, { pointerId: 1 })
    fireEvent.pointerMove(corner, { clientX: 250, clientY: 150, pointerId: 1 })
    expect(position('Top-right corner')).toEqual({ left: 75, top: 25 })

    fireEvent.pointerMove(corner, { clientX: 900, clientY: -30, pointerId: 1 })
    expect(position('Top-right corner')).toEqual({ left: 100, top: 0 })
  })

  it('straightens the photo with the corners as adjusted and hands the result over', async () => {
    const props = await renderReady()
    await userEvent.click(screen.getByRole('button', { name: 'Move corner right' }))

    await userEvent.click(screen.getByRole('button', { name: 'Crop and straighten' }))

    await vi.waitFor(() => expect(props.onCropped).toHaveBeenCalledWith(cropped))
    const [file, corners] = straightenPhoto.mock.calls[0] as [File, Quad]
    expect(file).toBe(photo)
    expect(corners[0].x).toBeCloseTo(0.202)
    expect(corners.slice(1)).toEqual(FOUND.slice(1))
  })

  it('refuses corners that cross over, without touching the photo', async () => {
    proposeCorners.mockResolvedValue([FOUND[0], FOUND[2], FOUND[1], FOUND[3]])
    const props = await renderReady()

    await userEvent.click(screen.getByRole('button', { name: 'Crop and straighten' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('simple four-sided shape')
    expect(straightenPhoto).not.toHaveBeenCalled()
    expect(props.onCropped).not.toHaveBeenCalled()
  })

  it('says so when the photo cannot be straightened, and lets the user go on', async () => {
    straightenPhoto.mockRejectedValue(new Error('too small'))
    const props = await renderReady()

    await userEvent.click(screen.getByRole('button', { name: 'Crop and straighten' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be straightened')
    expect(screen.getByRole('button', { name: 'Crop and straighten' })).toBeEnabled()
    expect(props.onCropped).not.toHaveBeenCalled()
  })

  it('offers to keep the whole photo or to retake it instead', async () => {
    const props = await renderReady()

    await userEvent.click(screen.getByRole('button', { name: 'Keep the whole photo' }))
    await userEvent.click(screen.getByRole('button', { name: 'Retake' }))

    expect(props.onKeepWhole).toHaveBeenCalledTimes(1)
    expect(props.onRetake).toHaveBeenCalledTimes(1)
  })
})
