import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { jpegFile } from '../test-utils/imageFixtures'
import PhotoCapture from './PhotoCapture'

const camera = vi.hoisted(() => ({
  isCameraSupported: vi.fn(),
  openRearCamera: vi.fn(),
  closeCamera: vi.fn(),
  capturePhoto: vi.fn(),
  describeCameraError: vi.fn(),
}))
const requestOrientationAccess = vi.hoisted(() => vi.fn())

vi.mock('./camera', () => camera)
// The corner editor has its own tests; here it is three buttons standing for its three outcomes.
vi.mock('./CropEditor', () => ({
  default: (props: { photo: File; onCropped: (file: File) => void; onKeepWhole: () => void; onRetake: () => void }) => (
    <div>
      <p>Cropping {props.photo.name}</p>
      <button type="button" onClick={() => props.onCropped(new File(['c'], 'cropped.jpg', { type: 'image/jpeg' }))}>
        stub crop
      </button>
      <button type="button" onClick={props.onKeepWhole}>
        stub keep whole
      </button>
      <button type="button" onClick={props.onRetake}>
        stub retake
      </button>
    </div>
  ),
}))
vi.mock('./level', async (importOriginal) => ({ ...(await importOriginal<object>()), requestOrientationAccess }))

const stream = { id: 'stream' } as unknown as MediaStream

function tilt(beta: number | null, gamma: number | null) {
  act(() => {
    window.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta, gamma }))
  })
}

async function openCamera() {
  await userEvent.click(screen.getByRole('button', { name: 'Open the camera' }))
  await screen.findByRole('button', { name: 'Take the photo' })
}

beforeEach(() => {
  vi.clearAllMocks()
  camera.isCameraSupported.mockReturnValue(true)
  camera.openRearCamera.mockResolvedValue(stream)
  camera.capturePhoto.mockResolvedValue(jpegFile('photo.jpg'))
  camera.describeCameraError.mockReturnValue('denied')
  requestOrientationAccess.mockResolvedValue(true)
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
  let blobs = 0
  URL.createObjectURL = vi.fn(() => `blob:photo-${(blobs += 1)}`)
  URL.revokeObjectURL = vi.fn()
})

describe('PhotoCapture', () => {
  it('starts with how to shoot a card, before any camera is opened', () => {
    render(<PhotoCapture onCapture={() => {}} onClose={() => {}} />)

    expect(screen.getByRole('dialog', { name: 'Take a photo of the card' })).toBeInTheDocument()
    expect(screen.getByText(/out of its sleeve/)).toBeInTheDocument()
    expect(screen.getByText(/no flash/)).toBeInTheDocument()
    expect(screen.getByText(/phone stand or a card-scanning rig/)).toBeInTheDocument()
    expect(camera.openRearCamera).not.toHaveBeenCalled()
  })

  it('asks for the motion sensor and the camera, then shows the live view', async () => {
    render(<PhotoCapture onCapture={() => {}} onClose={() => {}} />)
    await openCamera()

    expect(requestOrientationAccess).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('Camera preview')).toHaveProperty('srcObject', stream)
  })

  it('says when the phone is flat and when it is not', async () => {
    render(<PhotoCapture onCapture={() => {}} onClose={() => {}} />)
    await openCamera()
    expect(screen.getByText(/No level on this device/)).toBeInTheDocument()

    tilt(15, 0)
    expect(screen.getByRole('status')).toHaveTextContent('Tilt the phone until it is flat')

    tilt(1, -1)
    expect(screen.getByRole('status')).toHaveTextContent('Flat — hold still')
  })

  it('ignores the empty reading of a device without the sensor', async () => {
    render(<PhotoCapture onCapture={() => {}} onClose={() => {}} />)
    await openCamera()
    tilt(null, null)
    expect(screen.getByText(/No level on this device/)).toBeInTheDocument()
  })

  it('sends the shot to the corner editor, then shows the cropped result and hands it over only once kept', async () => {
    const onCapture = vi.fn()
    render(<PhotoCapture onCapture={onCapture} onClose={() => {}} />)
    await openCamera()

    await userEvent.click(screen.getByRole('button', { name: 'Take the photo' }))
    expect(await screen.findByText('Cropping photo.jpg')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'stub crop' }))
    expect(screen.getByAltText('The photo that will be added')).toHaveAttribute('src', 'blob:photo-2')
    expect(onCapture).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Use this photo' }))
    expect(onCapture).toHaveBeenCalledWith(expect.objectContaining({ name: 'cropped.jpg' }))
  })

  it('keeps the photo as shot when the user prefers the whole picture', async () => {
    const onCapture = vi.fn()
    render(<PhotoCapture onCapture={onCapture} onClose={() => {}} />)
    await openCamera()
    await userEvent.click(screen.getByRole('button', { name: 'Take the photo' }))

    await userEvent.click(await screen.findByRole('button', { name: 'stub keep whole' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use this photo' }))

    expect(onCapture).toHaveBeenCalledWith(expect.objectContaining({ name: 'photo.jpg' }))
  })

  it('goes back to the corners from the result, dropping the crop but not the shot', async () => {
    render(<PhotoCapture onCapture={() => {}} onClose={() => {}} />)
    await openCamera()
    await userEvent.click(screen.getByRole('button', { name: 'Take the photo' }))
    await userEvent.click(await screen.findByRole('button', { name: 'stub crop' }))

    await userEvent.click(screen.getByRole('button', { name: 'Adjust the corners' }))

    expect(screen.getByText('Cropping photo.jpg')).toBeInTheDocument()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-2')
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:photo-1')
  })

  it('lets the user retake, from the corners or from the result: the photo is dropped and the live view is back', async () => {
    const onCapture = vi.fn()
    render(<PhotoCapture onCapture={onCapture} onClose={() => {}} />)
    await openCamera()
    await userEvent.click(screen.getByRole('button', { name: 'Take the photo' }))

    await userEvent.click(await screen.findByRole('button', { name: 'stub retake' }))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-1')

    await userEvent.click(screen.getByRole('button', { name: 'Take the photo' }))
    await userEvent.click(await screen.findByRole('button', { name: 'stub crop' }))
    await userEvent.click(screen.getByRole('button', { name: 'Retake' }))

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-2')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-3')
    expect(screen.getByRole('button', { name: 'Take the photo' })).toBeInTheDocument()
    expect(onCapture).not.toHaveBeenCalled()
  })

  it('explains a refused camera and still offers the camera app', async () => {
    camera.openRearCamera.mockRejectedValue({ name: 'NotAllowedError' })
    render(<PhotoCapture onCapture={() => {}} onClose={() => {}} />)

    await userEvent.click(screen.getByRole('button', { name: 'Open the camera' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('not allowed to use the camera')
    expect(screen.getByLabelText('Use my camera app instead')).toBeInTheDocument()
  })

  it('reports a failed shot and lets the user try again', async () => {
    camera.capturePhoto.mockRejectedValueOnce(new Error('not ready'))
    render(<PhotoCapture onCapture={() => {}} onClose={() => {}} />)
    await openCamera()

    await userEvent.click(screen.getByRole('button', { name: 'Take the photo' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be taken')
    expect(screen.getByRole('button', { name: 'Take the photo' })).toBeEnabled()
  })

  it('sends a photo taken with the phone’s own camera app to the corner editor too', async () => {
    const onCapture = vi.fn()
    render(<PhotoCapture onCapture={onCapture} onClose={() => {}} />)

    await userEvent.upload(screen.getByLabelText('Use my camera app instead'), jpegFile('IMG_0001.JPG'))
    expect(screen.getByText('Cropping IMG_0001.JPG')).toBeInTheDocument()

    // No live view was ever opened: retaking returns to the tips, where both buttons are.
    await userEvent.click(screen.getByRole('button', { name: 'stub retake' }))
    expect(screen.getByLabelText('Use my camera app instead')).toBeInTheDocument()
    expect(onCapture).not.toHaveBeenCalled()
  })

  it('offers only the camera app where the browser cannot open a camera', () => {
    camera.isCameraSupported.mockReturnValue(false)
    render(<PhotoCapture onCapture={() => {}} onClose={() => {}} />)

    expect(screen.queryByRole('button', { name: 'Open the camera' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Use my camera app instead')).toBeInTheDocument()
  })

  it('closes on the Close button and on Escape', async () => {
    const onClose = vi.fn()
    render(<PhotoCapture onCapture={() => {}} onClose={onClose} />)

    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('switches the camera off when the page goes away', async () => {
    const { unmount } = render(<PhotoCapture onCapture={() => {}} onClose={() => {}} />)
    await openCamera()

    unmount()

    expect(camera.closeCamera).toHaveBeenCalledWith(stream)
  })
})
