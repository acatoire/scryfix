import { useEffect, useState } from 'react'
import { Octokit } from '@octokit/rest'
import { getGitHubAuth } from '../lib/githubAuth'

interface GitHubConnectProps {
  onConnected: (username: string) => void
}

function GitHubConnect({ onConnected }: GitHubConnectProps) {
  const [token, setToken] = useState('')
  // Starts as "checking" only when there is a token to check: a reload within the same tab keeps
  // the token in sessionStorage, and asking for it again would make storing it pointless.
  const [checking, setChecking] = useState(() => Boolean(getGitHubAuth().getToken()))
  const [error, setError] = useState<string | null>(null)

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
        if (!cancelled) setChecking(false)
      })
    return () => {
      cancelled = true
    }
    // Once, on mount: this restores a session, it doesn't track `onConnected` changing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleConnect(event: React.FormEvent) {
    event.preventDefault()
    // Trimmed once and used everywhere: a copy-pasted token often carries a trailing newline or
    // space, which GitHub rejects as bad credentials.
    const cleanToken = token.trim()
    setChecking(true)
    setError(null)
    try {
      const { data: user } = await new Octokit({ auth: cleanToken }).users.getAuthenticated()
      getGitHubAuth().setToken(cleanToken)
      onConnected(user.login)
    } catch {
      setError('GitHub did not accept that token — check that it was copied whole and has not expired.')
    } finally {
      setChecking(false)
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
