// GitHub OAuth Device Flow client (doc/project-plan.md §4.1). github.com's device-code and token
// endpoints send no CORS headers, so both calls go through the stateless CORS relay (relay/ at the
// repo root) — it holds no secret and no session, and it is the relay that knows the OAuth App's
// client id and the scope, not this code. The resulting token is handed to the same `GitHubAuth`
// store the PAT stand-in uses, so nothing downstream changes.

export interface DeviceFlowConfig {
  relayUrl: string
}

export function getDeviceFlowConfig(): DeviceFlowConfig | null {
  const relayUrl = import.meta.env.VITE_CORS_RELAY_URL as string | undefined
  if (!relayUrl) return null
  return { relayUrl: relayUrl.replace(/\/+$/, '') }
}

export interface DeviceCode {
  deviceCode: string
  userCode: string
  verificationUri: string
  expiresIn: number
  interval: number
}

export class DeviceFlowError extends Error {}

// A failure that says nothing about the sign-in itself (network drop, relay or GitHub hiccup):
// worth another try while polling.
class TransientError extends DeviceFlowError {}

// Where the user types the code. A constant, not the `verification_uri` of the response: that
// value ends up in a link the user is told to follow, and it arrives through the relay.
export const VERIFICATION_URI = 'https://github.com/login/device'

// GitHub's own values are 5 s and 900 s; the bounds keep a wrong or hostile response from making
// the app hammer the relay or wait forever.
const MIN_INTERVAL_SECONDS = 5
const MAX_INTERVAL_SECONDS = 60
const MAX_EXPIRES_SECONDS = 900
const MAX_CONSECUTIVE_FAILURES = 5

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback
}

async function postForm(
  url: string,
  params: Record<string, string>,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal,
    })
  } catch {
    throw new TransientError('Could not reach GitHub sign-in — check your connection and try again.')
  }
  if (response.status === 429 || response.status >= 500) {
    throw new TransientError(`GitHub sign-in failed (${response.status}).`)
  }
  if (!response.ok) throw new DeviceFlowError(`GitHub sign-in failed (${response.status}).`)
  try {
    return (await response.json()) as Record<string, unknown>
  } catch {
    throw new TransientError('GitHub sign-in returned an unreadable answer.')
  }
}

export async function requestDeviceCode(
  config: DeviceFlowConfig,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<DeviceCode> {
  const body = await postForm(`${config.relayUrl}/login/device/code`, {}, fetchImpl, signal)
  if (typeof body.device_code !== 'string' || typeof body.user_code !== 'string') {
    throw new DeviceFlowError(String(body.error_description ?? 'GitHub did not return a device code.'))
  }
  return {
    deviceCode: body.device_code,
    userCode: body.user_code,
    verificationUri: VERIFICATION_URI,
    expiresIn: clamp(body.expires_in, 0, MAX_EXPIRES_SECONDS, MAX_EXPIRES_SECONDS),
    interval: clamp(body.interval, MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS, MIN_INTERVAL_SECONDS),
  }
}

// Resolves after `ms`, or as soon as the signal aborts — a cancelled sign-in must not sit out the
// rest of its 5-second wait.
function sleepDefault(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done)
  })
}

export interface PollOptions {
  fetchImpl?: typeof fetch
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  signal?: AbortSignal
}

const CANCELLED = 'Sign-in cancelled.'

// Polls until the user authorizes (returns the token) or the flow ends (throws DeviceFlowError):
// `authorization_pending` keeps waiting, `slow_down` adds 5s to the interval per GitHub's rules.
// A request that fails for a reason unrelated to the sign-in is retried at the next tick — the
// user is in another tab typing a code, and one dropped request must not throw that away.
export async function pollForToken(
  config: DeviceFlowConfig,
  code: DeviceCode,
  { fetchImpl = fetch, sleep = sleepDefault, signal }: PollOptions = {},
): Promise<string> {
  let intervalSeconds = clamp(code.interval, MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS, MIN_INTERVAL_SECONDS)
  let failures = 0
  const deadline = Date.now() + clamp(code.expiresIn, 0, MAX_EXPIRES_SECONDS, MAX_EXPIRES_SECONDS) * 1000
  while (Date.now() < deadline) {
    await sleep(intervalSeconds * 1000, signal)
    if (signal?.aborted) throw new DeviceFlowError(CANCELLED)
    let body: Record<string, unknown>
    try {
      body = await postForm(
        `${config.relayUrl}/login/oauth/access_token`,
        { device_code: code.deviceCode },
        fetchImpl,
        signal,
      )
    } catch (err) {
      if (signal?.aborted) throw new DeviceFlowError(CANCELLED)
      if (!(err instanceof TransientError) || ++failures >= MAX_CONSECUTIVE_FAILURES) throw err
      continue
    }
    failures = 0
    if (typeof body.access_token === 'string') return body.access_token
    switch (body.error) {
      case 'authorization_pending':
        break
      case 'slow_down':
        intervalSeconds = Math.min(MAX_INTERVAL_SECONDS, intervalSeconds + 5)
        break
      case 'expired_token':
        throw new DeviceFlowError('The sign-in code expired — start again.')
      case 'access_denied':
        throw new DeviceFlowError('Sign-in was denied on GitHub.')
      default:
        throw new DeviceFlowError(String(body.error_description ?? body.error ?? 'Unknown sign-in error.'))
    }
  }
  throw new DeviceFlowError('The sign-in code expired — start again.')
}
