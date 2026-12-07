import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MAX_ATTACHMENT_BYTES } from '../../report/attachmentRules'
import { jpegFile, pngFile } from '../../test-utils/imageFixtures'
import type { Attachment, WizardStepDef } from '../types'
import AttachmentsStep from './AttachmentsStep'

const step: WizardStepDef & { kind: 'attachments' } = {
  kind: 'attachments',
  id: 'fix_files',
  label: 'Upload the correct image',
  required: true,
}

describe('AttachmentsStep', () => {
  it('shows the required marker', () => {
    render(<AttachmentsStep step={step} value={[]} onChange={() => {}} />)
    expect(screen.getByText('(required)')).toBeInTheDocument()
  })

  it('does not show a required marker when the step is optional', () => {
    render(
      <AttachmentsStep step={{ ...step, required: false }} value={[]} onChange={() => {}} />,
    )
    expect(screen.queryByText('(required)')).not.toBeInTheDocument()
  })

  it('adds an uploaded file as a file-kind attachment', async () => {
    const onChange = vi.fn()
    render(<AttachmentsStep step={step} value={[]} onChange={onChange} />)

    const file = pngFile()
    const input = screen.getByLabelText('Upload image', { selector: 'input' })
    await userEvent.upload(input, file)

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    const added = onChange.mock.calls[0][0] as Attachment[]
    expect(added).toHaveLength(1)
    expect(added[0].value).toMatchObject({ kind: 'file', file, format: 'png' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('states the accepted formats and size limit', () => {
    render(<AttachmentsStep step={step} value={[]} onChange={() => {}} />)
    expect(screen.getByText('PNG, JPEG, GIF, WebP or AVIF, up to 10.0 MB each.')).toBeInTheDocument()
  })

  it('rejects a file that is not really an image, and says why', async () => {
    const onChange = vi.fn()
    render(<AttachmentsStep step={step} value={[]} onChange={onChange} />)

    const fake = new File(['<html>'], 'card.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Upload image', { selector: 'input' }), fake)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'card.png is not a supported image — use PNG, JPEG, GIF, WebP or AVIF.',
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps the valid files of a batch and lists only the rejected ones', async () => {
    const onChange = vi.fn()
    render(<AttachmentsStep step={step} value={[]} onChange={onChange} />)

    const tooBig = pngFile('huge.png')
    Object.defineProperty(tooBig, 'size', { value: MAX_ATTACHMENT_BYTES + 1 })
    const good = jpegFile('IMG_1234.JPG')
    await userEvent.upload(screen.getByLabelText('Upload image', { selector: 'input' }), [tooBig, good])

    expect(await screen.findByRole('alert')).toHaveTextContent(/huge\.png is 10\.0 MB — the limit is 10\.0 MB/)
    const added = onChange.mock.calls[0][0] as Attachment[]
    expect(added).toHaveLength(1)
    expect(added[0].value).toMatchObject({ kind: 'file', file: good, format: 'jpeg' })
  })

  it('clears a previous rejection once a valid file is added', async () => {
    render(<AttachmentsStep step={step} value={[]} onChange={() => {}} />)
    const input = screen.getByLabelText('Upload image', { selector: 'input' })

    await userEvent.upload(input, new File(['nope'], 'notes.png', { type: 'image/png' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    await userEvent.upload(input, pngFile())
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('adds a pasted url as a url-kind attachment and clears the draft', async () => {
    const onChange = vi.fn()
    render(<AttachmentsStep step={step} value={[]} onChange={onChange} />)

    const input = screen.getByPlaceholderText('https://…')
    await userEvent.type(input, 'https://example.com/fix.png')
    await userEvent.click(screen.getByRole('button', { name: 'Add link' }))

    const added = onChange.mock.calls[0][0] as Attachment[]
    expect(added[0].value).toEqual({ kind: 'url', url: 'https://example.com/fix.png' })
    expect(input).toHaveValue('')
  })

  it('refuses a pasted link that is not http(s), and says why', async () => {
    const onChange = vi.fn()
    render(<AttachmentsStep step={step} value={[]} onChange={onChange} />)

    await userEvent.type(screen.getByPlaceholderText('https://…'), 'javascript:alert(1)')
    await userEvent.click(screen.getByRole('button', { name: 'Add link' }))

    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('starting with https://')
  })

  it('renders existing attachments and removes one on click', async () => {
    const existing: Attachment[] = [
      { id: '1', value: { kind: 'url', url: 'https://example.com/fix.png' } },
      { id: '2', value: { kind: 'file', file: new File(['x'], 'a.png'), previewUrl: 'blob:1' } },
    ]
    const onChange = vi.fn()
    render(<AttachmentsStep step={step} value={existing} onChange={onChange} />)

    expect(screen.getByRole('link', { name: 'https://example.com/fix.png' })).toBeInTheDocument()
    expect(screen.getByText('a.png')).toBeInTheDocument()

    await userEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0])

    expect(onChange).toHaveBeenCalledWith([existing[1]])
  })

  it('has no "Take a photo" button where the browser cannot open a camera', () => {
    render(<AttachmentsStep step={step} value={[]} onChange={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Take a photo' })).not.toBeInTheDocument()
  })

  it('opens the photo page and adds the photo kept there like any uploaded file', async () => {
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn() } })
    const onChange = vi.fn()
    try {
      render(<AttachmentsStep step={step} value={[]} onChange={onChange} />)

      await userEvent.click(screen.getByRole('button', { name: 'Take a photo' }))
      expect(await screen.findByRole('dialog', { name: 'Take a photo of the card' })).toBeInTheDocument()

      const photo = jpegFile('IMG_0001.JPG')
      await userEvent.upload(screen.getByLabelText('Use my camera app instead'), photo)
      await userEvent.click(await screen.findByRole('button', { name: 'Keep the whole photo' }))
      await userEvent.click(screen.getByRole('button', { name: 'Use this photo' }))

      await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
      expect((onChange.mock.calls[0][0] as Attachment[])[0].value).toMatchObject({ kind: 'file', file: photo, format: 'jpeg' })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
