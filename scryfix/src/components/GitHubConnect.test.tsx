import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import GitHubConnect from './GitHubConnect'

const mockGetAuthenticated = vi.fn()
const mockSetToken = vi.fn()
const mockGetToken = vi.fn<() => string | null>()

vi.mock('@octokit/rest', () => ({
  Octokit: vi.fn().mockImplementation(function Octokit() {
    return { users: { getAuthenticated: mockGetAuthenticated } }
  }),
}))

vi.mock('../lib/githubAuth', () => ({
  getGitHubAuth: () => ({ getToken: mockGetToken, setToken: mockSetToken }),
}))

describe('GitHubConnect', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetToken.mockReturnValue(null)
  })

  it('disables the connect button until a token is entered', () => {
    render(<GitHubConnect onConnected={() => {}} />)
    expect(screen.getByRole('button', { name: 'Connect GitHub' })).toBeDisabled()
  })

  it('verifies the token, stores it, and reports the username on success', async () => {
    mockGetAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
    const onConnected = vi.fn()
    render(<GitHubConnect onConnected={onConnected} />)

    await userEvent.type(screen.getByLabelText('GitHub personal access token'), 'ghp_example')
    await userEvent.click(screen.getByRole('button', { name: 'Connect GitHub' }))

    expect(mockSetToken).toHaveBeenCalledWith('ghp_example')
    expect(onConnected).toHaveBeenCalledWith('octocat')
  })

  it('shows an error and does not call onConnected when the token is invalid', async () => {
    mockGetAuthenticated.mockRejectedValue(new Error('Bad credentials'))
    const onConnected = vi.fn()
    render(<GitHubConnect onConnected={onConnected} />)

    await userEvent.type(screen.getByLabelText('GitHub personal access token'), 'bad-token')
    await userEvent.click(screen.getByRole('button', { name: 'Connect GitHub' }))

    expect(await screen.findByText(/did not accept that token/)).toBeInTheDocument()
    expect(onConnected).not.toHaveBeenCalled()
    expect(mockSetToken).not.toHaveBeenCalled()
  })

  it('trims the pasted token before verifying and storing it', async () => {
    const { Octokit } = await import('@octokit/rest')
    mockGetAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
    render(<GitHubConnect onConnected={() => {}} />)

    await userEvent.type(screen.getByLabelText('GitHub personal access token'), '  ghp_example  ')
    await userEvent.click(screen.getByRole('button', { name: 'Connect GitHub' }))

    expect(Octokit).toHaveBeenCalledWith({ auth: 'ghp_example' })
    expect(mockSetToken).toHaveBeenCalledWith('ghp_example')
  })

  it('restores the session from a token already stored in this tab, without asking again', async () => {
    mockGetToken.mockReturnValue('ghp_stored')
    mockGetAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
    const onConnected = vi.fn()
    render(<GitHubConnect onConnected={onConnected} />)

    await waitFor(() => expect(onConnected).toHaveBeenCalledWith('octocat'))
    expect(mockSetToken).not.toHaveBeenCalled()
  })

  it('forgets a stored token that GitHub no longer accepts and shows the form', async () => {
    mockGetToken.mockReturnValue('ghp_revoked')
    mockGetAuthenticated.mockRejectedValue(new Error('Bad credentials'))
    const onConnected = vi.fn()
    render(<GitHubConnect onConnected={onConnected} />)

    await waitFor(() => expect(mockSetToken).toHaveBeenCalledWith(null))
    expect(onConnected).not.toHaveBeenCalled()
    expect(screen.queryByText(/did not accept that token/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('GitHub personal access token')).toBeInTheDocument()
  })

  it('asks for a classic token with the public_repo scope', () => {
    render(<GitHubConnect onConnected={() => {}} />)
    expect(screen.getByText(/classic/)).toBeInTheDocument()
    expect(screen.getByText('public_repo')).toBeInTheDocument()
  })
})
