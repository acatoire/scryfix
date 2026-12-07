import { useEffect, useRef, useState } from 'react'
import { Octokit } from '@octokit/rest'
import {
  getDeviceFlowConfig,
  pollForToken,
  requestDeviceCode,
  type DeviceCode,
  type DeviceFlowConfig,
} from '../lib/deviceFlow'
import { getGitHubAuth } from '../lib/githubAuth'

interface GitHubConnectProps {
  onConnected: (username: string) => void
  // What signing in is for on this screen — it names the button, so nobody wonders why a card
  // report asks for their GitHub account.
  purpose?: 'publish' | 'confirm'
}

const SIGN_IN_LABEL = {
  publish: 'Connect GitHub to publish this report',
  confirm: 'Connect GitHub to confirm this report',
}

// A reload within the same tab keeps the token in sessionStorage, and asking to sign in again
// would make storing it pointless: check the stored token once on mount, whichever sign-in form is
// shown. Returns true while that check is running (only when there is a token to check).
function useRestoredSession(onConnected: (username: string) => void): boolean {
  const [restoring, setRestoring] = useState(() => Boolean(getGitHubAuth().getToken()))

  useEffect(() => {
    const stored = getGitHubAuth().getToken()
    if (!stored) return
    let cancelled = false
    new Octokit({ auth: stored }).users
      .getAuthenticated()
      .then(({ data: user }) => {
        if (!cancelled) onConnected(user.login)
      })
      .catch(() => {
        // Expired or revoked since it was stored — forget it and fall back to the form, silently.
        getGitHubAuth().setToken(null)
      })
      .finally(() => {
        if (!cancelled) setRestoring(false)
      })
    return () => {
      cancelled = true
    }
    // Once, on mount: this restores a session, it doesn't track `onConnected` changing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return restoring
}

// Real sign-in (doc/project-plan.md §4.1): show a code + link, poll GitHub through the CORS relay
// until the user authorizes. Only used once VITE_GITHUB_CLIENT_ID / VITE_CORS_RELAY_URL are set.
function DeviceFlowConnect({
  config,
  onConnected,
  purpose = 'publish',
}: GitHubConnectProps & { config: DeviceFlowConfig }) {
  const [code, setCode] = useState<DeviceCode | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const restoring = useRestoredSession(onConnected)
  // The sign-in in progress, if any. Aborted on Cancel and when the component goes away —
  // otherwise the polling loop would keep calling the relay every few seconds for up to 15 minutes
  // after the user left the screen.
  const attempt = useRef<AbortController | null>(null)

  useEffect(() => () => attempt.current?.abort(), [])

  async function handleStart() {
    const controller = new AbortController()
    attempt.current = controller
    setStarting(true)
    setError(null)
    try {
      const deviceCode = await requestDeviceCode(config, fetch, controller.signal)
      if (controller.signal.aborted) return
      setCode(deviceCode)
      const token = await pollForToken(config, deviceCode, { signal: controller.signal })
      const { data: user } = await new Octokit({ auth: token }).users.getAuthenticated()
      if (controller.signal.aborted) return
      getGitHubAuth().setToken(token)
      onConnected(user.login)
    } catch (err) {
      // Cancelled by the user or by unmounting: nothing to report.
      if (controller.signal.aborted) return
      setCode(null)
      setError(err instanceof Error ? err.message : 'Could not sign in to GitHub.')
    } finally {
      if (attempt.current === controller) {
        attempt.current = null
        setStarting(false)
      }
    }
  }

  function handleCancel() {
    attempt.current?.abort()
    attempt.current = null
    setCode(null)
    setStarting(false)
  }

  return (
    <div className="github-connect">
      {code ? (
        <p>
          Go to{' '}
          <a href={code.verificationUri} target="_blank" rel="noreferrer">
            {code.verificationUri}
          </a>{' '}
          and enter the code <strong>{code.userCode}</strong>. Waiting for you to authorize…{' '}
          <button type="button" className="wizard-link-button" onClick={handleCancel}>
            Cancel
          </button>
        </p>
      ) : (
        <button
          type="button"
          className="github-connect-button"
          onClick={() => void handleStart()}
          disabled={starting || restoring}
        >
          {restoring ? 'Checking…' : SIGN_IN_LABEL[purpose]}
        </button>
      )}
      {error && <p className="wizard-error">{error}</p>}
      {/* Every claim here is a property of the code, not a promise: the token lives in
          sessionStorage (githubAuth.ts), the scope is fixed to public_repo by the relay, and the
          relay forwards without storing (relay/worker.js). Change those, change this text. */}
      <div className="github-connect-privacy">
        <p>
          <strong>What this gives Scryfix: nothing it can keep.</strong> The report is published by
          your own browser, under your name — that is the only reason to connect.
        </p>
        <ul>
          <li>You sign in on github.com. Your password never comes through this site.</li>
          <li>
            Scryfix has no server and no database. The access GitHub grants stays in this browser tab
            and is forgotten when you close it; the relay it comes through only forwards it and
            stores nothing.
          </li>
          <li>
            It covers your <strong>public</strong> repositories only, which is what opening a pull
            request needs. No private repository, no email address, no account settings.
          </li>
          <li>
            You can withdraw it at any time on GitHub, under{' '}
            <a href="https://github.com/settings/applications" target="_blank" rel="noreferrer">
              Settings → Applications
            </a>
            .
          </li>
        </ul>
      </div>
    </div>
  )
}

function GitHubConnect({ onConnected, purpose }: GitHubConnectProps) {
  const deviceFlowConfig = getDeviceFlowConfig()
  return deviceFlowConfig ? (
    <DeviceFlowConnect config={deviceFlowConfig} onConnected={onConnected} purpose={purpose} />
  ) : (
    <PatConnect onConnected={onConnected} />
  )
}

function PatConnect({ onConnected }: GitHubConnectProps) {
  const [token, setToken] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const restoring = useRestoredSession(onConnected)
  const checking = submitting || restoring

  async function handleConnect(event: React.FormEvent) {
    event.preventDefault()
    // Trimmed once and used everywhere: a copy-pasted token often carries a trailing newline or
    // space, which GitHub rejects as bad credentials.
    const cleanToken = token.trim()
    setSubmitting(true)
    setError(null)
    try {
      const { data: user } = await new Octokit({ auth: cleanToken }).users.getAuthenticated()
      getGitHubAuth().setToken(cleanToken)
      onConnected(user.login)
    } catch {
      setError('GitHub did not accept that token — check that it was copied whole and has not expired.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="github-connect" onSubmit={(event) => void handleConnect(event)}>
      <label className="wizard-field" htmlFor="github-pat">
        GitHub personal access token
        <input
          id="github-pat"
          type="password"
          autoComplete="off"
          placeholder="ghp_…"
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
      </label>
      <p className="github-connect-hint">
        Dev-only sign-in: paste a <strong>classic</strong> personal access token with the{' '}
        <code>public_repo</code> scope. (A fine-grained token only works on repositories you own, so it
        can't open a pull request here unless you are the owner.) Kept in this tab's session storage
        only — never sent anywhere but api.github.com.
      </p>
      {error && <p className="wizard-error">{error}</p>}
      <button type="submit" disabled={checking || !token.trim()}>
        {checking ? 'Checking…' : 'Connect GitHub'}
      </button>
    </form>
  )
}

export default GitHubConnect
