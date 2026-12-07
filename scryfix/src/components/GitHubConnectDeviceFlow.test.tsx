import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import GitHubConnect from './GitHubConnect'

const mockGetAuthenticated = vi.fn()
const mockSetToken = vi.fn()
let storedToken: string | null = null
const requestDeviceCode = vi.fn()
const pollForToken = vi.fn()

vi.mock('@octokit/rest', () => ({
  Octokit: vi.fn().mockImplementation(function Octokit() {
    return { users: { getAuthenticated: mockGetAuthenticated } }
  }),
}))

vi.mock('../lib/githubAuth', () => ({
  getGitHubAuth: () => ({ getToken: () => storedToken, setToken: mockSetToken }),
}))

vi.mock('../lib/deviceFlow', () => ({
  getDeviceFlowConfig: () => ({ relayUrl: 'https://relay.example' }),
  requestDeviceCode: (...args: unknown[]) => requestDeviceCode(...args),
  pollForToken: (...args: unknown[]) => pollForToken(...args),
}))

const deviceCode = {
  deviceCode: 'dev',
  userCode: 'ABCD-1234',
  verificationUri: 'https://github.com/login/device',
  expiresIn: 900,
  interval: 5,
}

describe('GitHubConnect (Device Flow configured)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    storedToken = null
  })

  it('shows the user code, then stores the token and reports the username', async () => {
    requestDeviceCode.mockResolvedValue(deviceCode)
    let release!: (token: string) => void
    pollForToken.mockReturnValue(new Promise<string>((resolve) => (release = resolve)))
    mockGetAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
    const onConnected = vi.fn()
    render(<GitHubConnect onConnected={onConnected} />)

    await userEvent.click(screen.getByRole('button', { name: 'Connect GitHub to publish this report' }))
    expect(await screen.findByText('ABCD-1234')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'https://github.com/login/device' })).toBeInTheDocument()

    release('gho_token')
    await vi.waitFor(() => expect(onConnected).toHaveBeenCalledWith('octocat'))
    expect(mockSetToken).toHaveBeenCalledWith('gho_token')
  })

  it('shows the error and lets the user retry when sign-in fails', async () => {
    requestDeviceCode.mockResolvedValue(deviceCode)
    pollForToken.mockRejectedValue(new Error('Sign-in was denied on GitHub.'))
    render(<GitHubConnect onConnected={() => {}} />)

    await userEvent.click(screen.getByRole('button', { name: 'Connect GitHub to publish this report' }))

    expect(await screen.findByText('Sign-in was denied on GitHub.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect GitHub to publish this report' })).toBeEnabled()
  })

  it('cancels the sign-in from the Cancel button, without an error message', async () => {
    requestDeviceCode.mockResolvedValue(deviceCode)
    pollForToken.mockImplementation(
      (_config: unknown, _code: unknown, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Sign-in cancelled.')))),
    )
    const onConnected = vi.fn()
    render(<GitHubConnect onConnected={onConnected} />)

    await userEvent.click(screen.getByRole('button', { name: 'Connect GitHub to publish this report' }))
    await screen.findByText('ABCD-1234')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByText('ABCD-1234')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect GitHub to publish this report' })).toBeEnabled()
    expect(screen.queryByText(/cancelled/)).not.toBeInTheDocument()
    expect(pollForToken.mock.calls[0][2].signal.aborted).toBe(true)
    expect(onConnected).not.toHaveBeenCalled()
  })

  it('stops polling when the screen goes away', async () => {
    requestDeviceCode.mockResolvedValue(deviceCode)
    pollForToken.mockReturnValue(new Promise(() => {}))
    const { unmount } = render(<GitHubConnect onConnected={() => {}} />)

    await userEvent.click(screen.getByRole('button', { name: 'Connect GitHub to publish this report' }))
    await screen.findByText('ABCD-1234')
    unmount()

    expect(pollForToken.mock.calls[0][2].signal.aborted).toBe(true)
  })

  it('restores a session whose token is still in this tab, without a new sign-in', async () => {
    storedToken = 'gho_stored'
    mockGetAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
    const onConnected = vi.fn()
    render(<GitHubConnect onConnected={onConnected} />)

    await vi.waitFor(() => expect(onConnected).toHaveBeenCalledWith('octocat'))
    expect(requestDeviceCode).not.toHaveBeenCalled()
  })

  it('forgets a stored token GitHub no longer accepts and offers to sign in', async () => {
    storedToken = 'gho_revoked'
    mockGetAuthenticated.mockRejectedValue({ status: 401 })
    render(<GitHubConnect onConnected={() => {}} />)

    expect(await screen.findByRole('button', { name: 'Connect GitHub to publish this report' })).toBeEnabled()
    expect(mockSetToken).toHaveBeenCalledWith(null)
  })

  it('names the button after what signing in is for, and says what the access covers', () => {
    render(<GitHubConnect onConnected={() => {}} purpose="confirm" />)

    expect(screen.getByRole('button', { name: 'Connect GitHub to confirm this report' })).toBeInTheDocument()
    expect(screen.getByText(/Your password never comes through this site/)).toBeInTheDocument()
    expect(screen.getByText(/No private repository, no email address/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Settings → Applications' })).toHaveAttribute(
      'href',
      'https://github.com/settings/applications',
    )
  })

  it('uses a generic message for non-Error failures', async () => {
    requestDeviceCode.mockRejectedValue('nope')
    render(<GitHubConnect onConnected={() => {}} />)

    await userEvent.click(screen.getByRole('button', { name: 'Connect GitHub to publish this report' }))

    expect(await screen.findByText('Could not sign in to GitHub.')).toBeInTheDocument()
  })
})
