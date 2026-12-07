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
  URL.createObjectURL = vi.fn(() => 'blob:photo')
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

  it('shows the photo for review and hands it over only once kept', async () => {
    const onCapture = vi.fn()
    render(<PhotoCapture onCapture={onCapture} onClose={() => {}} />)
    await openCamera()

    await userEvent.click(screen.getByRole('button', { name: 'Take the photo' }))
    expect(await screen.findByAltText('The photo you just took')).toHaveAttribute('src', 'blob:photo')
    expect(onCapture).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Use this photo' }))
    expect(onCapture).toHaveBeenCalledWith(expect.objectContaining({ name: 'photo.jpg' }))
  })

  it('lets the user retake: the rejected photo is dropped and the live view is back', async () => {
    const onCapture = vi.fn()
    render(<PhotoCapture onCapture={onCapture} onClose={() => {}} />)
    await openCamera()
    await userEvent.click(screen.getByRole('button', { name: 'Take the photo' }))

    await userEvent.click(await screen.findByRole('button', { name: 'Retake' }))

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo')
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

  it('hands over a photo taken with the phone’s own camera app', async () => {
    const onCapture = vi.fn()
    render(<PhotoCapture onCapture={onCapture} onClose={() => {}} />)
    const file = jpegFile('IMG_0001.JPG')

    await userEvent.upload(screen.getByLabelText('Use my camera app instead'), file)

    expect(onCapture).toHaveBeenCalledWith(file)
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
