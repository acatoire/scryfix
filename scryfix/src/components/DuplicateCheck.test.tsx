import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeCard } from '../test-utils/scryfallFixtures'

const findRelatedReports = vi.fn()
const confirmOpenReport = vi.fn()
let token: string | null = null
const setToken = vi.fn((value: string | null) => {
  token = value
})

vi.mock('../lib/duplicates', () => ({
  findRelatedReports: (...args: unknown[]) => findRelatedReports(...args),
}))
vi.mock('../lib/github', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/github')>()),
  confirmOpenReport: (...args: unknown[]) => confirmOpenReport(...args),
}))
vi.mock('../lib/githubAuth', () => ({
  getGitHubAuth: () => ({ getToken: () => token, setToken }),
}))
vi.mock('./GitHubConnect', () => ({
  default: ({ onConnected }: { onConnected: (username: string) => void }) => (
    <button type="button" onClick={() => onConnected('octocat')}>
      Fake connect
    </button>
  ),
}))

import DuplicateCheck from './DuplicateCheck'

const card = makeCard()
const openReport = {
  status: 'open',
  title: '[missing_image_language] X',
  url: 'https://gh/pull/7',
  errorType: 'missing_image_language',
  prNumber: 7,
}
const mergedReport = { status: 'merged', title: 'a.json', url: 'https://gh/a.json', errorType: null, prNumber: null }

beforeEach(() => {
  vi.clearAllMocks()
  token = null
})

describe('DuplicateCheck', () => {
  it('shows a loading state, then an empty message', async () => {
    findRelatedReports.mockResolvedValue([])
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={() => {}} />)
    expect(screen.getByText('Checking existing reports…')).toBeInTheDocument()
    expect(await screen.findByText('No existing reports for this card.')).toBeInTheDocument()
    expect(findRelatedReports).toHaveBeenCalledWith(expect.anything(), card.set, card.collector_number)
  })

  it('lists open and merged reports', async () => {
    findRelatedReports.mockResolvedValue([openReport, mergedReport])
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={() => {}} />)
    expect(await screen.findByRole('link', { name: '[missing_image_language] X' })).toHaveAttribute(
      'href',
      'https://gh/pull/7',
    )
    expect(screen.getByText('Open PR')).toBeInTheDocument()
    expect(screen.getByText('Merged')).toBeInTheDocument()
    expect(screen.getByText('(missing_image_language)')).toBeInTheDocument()
  })

  it('lets the user continue when the lookup fails', async () => {
    findRelatedReports.mockRejectedValue(new Error('rate limited'))
    const onStart = vi.fn()
    render(<DuplicateCheck card={card} onStart={onStart} onCancel={() => {}} />)
    expect(await screen.findByText(/Could not check existing reports/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Start report' }))
    expect(onStart).toHaveBeenCalledWith('missing_image_language')
  })

  it('starts the chosen wizard', async () => {
    findRelatedReports.mockResolvedValue([])
    const onStart = vi.fn()
    render(<DuplicateCheck card={card} onStart={onStart} onCancel={() => {}} />)
    await screen.findByText('No existing reports for this card.')

    expect(screen.getByRole('radio', { name: 'Missing language version' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Missing language version' })).toHaveAccessibleDescription(
      /exists in English/,
    )
    await userEvent.click(screen.getByText('Other data error'))
    await userEvent.click(screen.getByRole('button', { name: 'Start report' }))
    expect(onStart).toHaveBeenCalledWith('other')
  })

  it('offers a Mythic Tools search for the card', async () => {
    findRelatedReports.mockResolvedValue([])
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={() => {}} />)
    await screen.findByText('No existing reports for this card.')

    await userEvent.click(screen.getByLabelText('Also search this card on Mythic Tools'))
    expect(screen.getByRole('link', { name: `Search ${card.name} on Mythic Tools` })).toHaveAttribute(
      'href',
      `https://mythic.tools/cards/search?q=${encodeURIComponent(card.name)}`,
    )
  })

  it('keeps the wizard of a multi-card report instead of offering the choice again', async () => {
    findRelatedReports.mockResolvedValue([openReport])
    const onStart = vi.fn()
    render(<DuplicateCheck card={card} onStart={onStart} onCancel={() => {}} lockedWizardId="other" />)

    // The known reports of this card are still shown.
    expect(await screen.findByRole('link', { name: '[missing_image_language] X' })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'What kind of problem is it?' })).not.toBeInTheDocument()
    expect(screen.getByText('Other data error')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(onStart).toHaveBeenCalledWith('other')
  })

  it('calls onCancel from Back', async () => {
    findRelatedReports.mockResolvedValue([])
    const onCancel = vi.fn()
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={onCancel} />)
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onCancel).toHaveBeenCalled()
  })

  it('asks to connect GitHub before confirming, then sends thumbs-up with the comment', async () => {
    findRelatedReports.mockResolvedValue([openReport])
    confirmOpenReport.mockResolvedValue(undefined)
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={() => {}} />)

    await userEvent.click(await screen.findByRole('button', { name: '👍 Still present' }))
    await userEvent.click(screen.getByRole('button', { name: 'Fake connect' }))
    await userEvent.type(screen.getByLabelText('Add a short comment (optional)'), 'still there')
    await userEvent.click(screen.getByRole('button', { name: 'Send confirmation' }))

    expect(confirmOpenReport).toHaveBeenCalledWith(expect.anything(), expect.anything(), 7, 'still there')
    expect(await screen.findByText(/thanks for confirming/)).toBeInTheDocument()
  })

  it('shows the error when confirming fails', async () => {
    token = 'abc'
    findRelatedReports.mockResolvedValue([openReport])
    confirmOpenReport.mockRejectedValue(new Error('boom'))
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={() => {}} />)

    await userEvent.click(await screen.findByRole('button', { name: '👍 Still present' }))
    await userEvent.click(screen.getByRole('button', { name: 'Send confirmation' }))

    expect(await screen.findByText(/boom/)).toBeInTheDocument()
  })

  it('sends the confirmation once, however many times the button is clicked', async () => {
    token = 'abc'
    findRelatedReports.mockResolvedValue([openReport])
    let finish: () => void = () => {}
    confirmOpenReport.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={() => {}} />)

    await userEvent.click(await screen.findByRole('button', { name: '👍 Still present' }))
    await userEvent.click(screen.getByRole('button', { name: 'Send confirmation' }))
    const busy = screen.getByRole('button', { name: 'Sending…' })
    expect(busy).toBeDisabled()
    await userEvent.click(busy)
    finish()

    expect(await screen.findByText(/thanks for confirming/)).toBeInTheDocument()
    expect(confirmOpenReport).toHaveBeenCalledTimes(1)
  })

  it('forgets a token GitHub rejects and asks to connect again', async () => {
    token = 'expired'
    findRelatedReports.mockResolvedValue([openReport])
    confirmOpenReport.mockRejectedValueOnce({ status: 401, message: 'Bad credentials' }).mockResolvedValue(undefined)
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={() => {}} />)

    await userEvent.click(await screen.findByRole('button', { name: '👍 Still present' }))
    await userEvent.type(screen.getByLabelText('Add a short comment (optional)'), 'still there')
    await userEvent.click(screen.getByRole('button', { name: 'Send confirmation' }))

    expect(await screen.findByText(/no longer accepts this token/)).toBeInTheDocument()
    expect(setToken).toHaveBeenCalledWith(null)
    await userEvent.click(screen.getByRole('button', { name: 'Fake connect' }))
    // The comment typed before the failure is still there.
    expect(screen.getByLabelText('Add a short comment (optional)')).toHaveValue('still there')
    await userEvent.click(screen.getByRole('button', { name: 'Send confirmation' }))
    expect(await screen.findByText(/thanks for confirming/)).toBeInTheDocument()
  })

  it('starts each report with an empty comment and no leftover error, and can be cancelled', async () => {
    token = 'abc'
    const other = { ...openReport, title: '[other] Y', url: 'https://gh/pull/8', prNumber: 8 }
    findRelatedReports.mockResolvedValue([openReport, other])
    confirmOpenReport.mockRejectedValue(new Error('boom'))
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={() => {}} />)

    const [first, second] = await screen.findAllByRole('button', { name: '👍 Still present' })
    await userEvent.click(first)
    await userEvent.type(screen.getByLabelText('Add a short comment (optional)'), 'for the first one')
    await userEvent.click(screen.getByRole('button', { name: 'Send confirmation' }))
    expect(await screen.findByText(/boom/)).toBeInTheDocument()

    await userEvent.click(second)
    expect(screen.getByLabelText('Add a short comment (optional)')).toHaveValue('')
    expect(screen.queryByText(/boom/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('Add a short comment (optional)')).not.toBeInTheDocument()
  })

  it('does not offer a thumbs-up on merged reports', async () => {
    findRelatedReports.mockResolvedValue([mergedReport])
    render(<DuplicateCheck card={card} onStart={() => {}} onCancel={() => {}} />)
    expect(await screen.findByText('Merged')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '👍 Still present' })).not.toBeInTheDocument()
  })
})
