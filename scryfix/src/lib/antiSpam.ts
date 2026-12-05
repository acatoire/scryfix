// Client-side anti-spam gates (doc/project-plan.md §4.2). Soft gates only — there is no backend to
// enforce them server-side, they raise the bar for naive spam, nothing more.

export const MIN_WIZARD_DURATION_MS = 60_000
// Tunable: plan suggests 5–10 minutes between two PRs from the same account.
export const MIN_SUBMISSION_INTERVAL_MS = 5 * 60_000

export interface GateResult {
  ok: boolean
  remainingMs: number
}

export function checkWizardDuration(startedAt: number, now: number = Date.now()): GateResult {
  const remainingMs = Math.max(0, MIN_WIZARD_DURATION_MS - (now - startedAt))
  return { ok: remainingMs === 0, remainingMs }
}

export function checkSubmissionDelay(lastPrCreatedAt: string | null, now: number = Date.now()): GateResult {
  if (!lastPrCreatedAt) return { ok: true, remainingMs: 0 }
  const last = Date.parse(lastPrCreatedAt)
  if (Number.isNaN(last)) return { ok: true, remainingMs: 0 }
  // Clamped to the interval itself: `now` is this browser's clock, the PR date is GitHub's, and a
  // clock running an hour slow must not turn a 5-minute wait into "wait 65m".
  const remainingMs = Math.min(MIN_SUBMISSION_INTERVAL_MS, Math.max(0, last + MIN_SUBMISSION_INTERVAL_MS - now))
  return { ok: remainingMs === 0, remainingMs }
}

// The browser's own record of the last report it submitted for an account. GitHub's answer alone
// isn't enough: it is one request that can fail, and it is compared against a different clock.
// localStorage, not sessionStorage — "open a new tab" must not be a way around the delay.
const LAST_SUBMISSION_KEY_PREFIX = 'scryfix.lastSubmission.'

export function recordSubmission(username: string, now: number = Date.now()): void {
  try {
    localStorage.setItem(LAST_SUBMISSION_KEY_PREFIX + username.toLowerCase(), new Date(now).toISOString())
  } catch {
    // Storage full or disabled — the GitHub lookup is still there.
  }
}

export function lastRecordedSubmission(username: string): string | null {
  try {
    return localStorage.getItem(LAST_SUBMISSION_KEY_PREFIX + username.toLowerCase())
  } catch {
    return null
  }
}

// The later of two ISO dates, ignoring nulls and anything unparseable.
export function latestDate(...dates: (string | null)[]): string | null {
  let latest: string | null = null
  for (const date of dates) {
    if (!date || Number.isNaN(Date.parse(date))) continue
    if (!latest || Date.parse(date) > Date.parse(latest)) latest = date
  }
  return latest
}

export function formatWait(remainingMs: number): string {
  const seconds = Math.ceil(remainingMs / 1000)
  if (seconds < 60) return `${seconds}s`
  return `${Math.ceil(seconds / 60)}m`
}

export function wizardTooFastMessage(remainingMs: number): string {
  return `That was quick! Please take a moment to double-check your answers — you can submit in ${formatWait(remainingMs)}.`
}

export function submissionTooSoonMessage(remainingMs: number): string {
  return `You've just submitted a report — please wait ${formatWait(remainingMs)} before sending another.`
}
