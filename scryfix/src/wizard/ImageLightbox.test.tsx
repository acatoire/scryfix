import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ImageLightbox from './ImageLightbox'

describe('ImageLightbox', () => {
  it('renders the given image', () => {
    render(<ImageLightbox url="https://example.com/big.png" onClose={() => {}} />)
    expect(screen.getByRole('presentation')).toHaveAttribute('src', 'https://example.com/big.png')
  })

  it('calls onClose when the overlay is clicked', async () => {
    const onClose = vi.fn()
    render(<ImageLightbox url="https://example.com/big.png" onClose={onClose} />)

    await userEvent.click(screen.getByRole('presentation'))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('is announced as a modal dialog and takes focus when it opens', () => {
    render(<ImageLightbox url="https://example.com/big.png" onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Image preview' })).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
  })

  it('closes on Escape and on the Close button', async () => {
    const onClose = vi.fn()
    render(<ImageLightbox url="https://example.com/big.png" onClose={onClose} />)

    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)

    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('hands focus back to what opened it when it closes', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()

    const { unmount } = render(<ImageLightbox url="https://example.com/big.png" onClose={() => {}} />)
    expect(opener).not.toHaveFocus()
    unmount()

    expect(opener).toHaveFocus()
    opener.remove()
  })
})
