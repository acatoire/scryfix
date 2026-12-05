import { describe, expect, it } from 'vitest'
import {
  MIN_SUBMISSION_INTERVAL_MS,
  MIN_WIZARD_DURATION_MS,
  checkSubmissionDelay,
  checkWizardDuration,
  formatWait,
  lastRecordedSubmission,
  latestDate,
  recordSubmission,
  submissionTooSoonMessage,
  wizardTooFastMessage,
} from './antiSpam'

describe('checkWizardDuration', () => {
  it('blocks when under the minimum and reports the remaining time', () => {
    const result = checkWizardDuration(1000, 1000 + 20_000)
    expect(result).toEqual({ ok: false, remainingMs: MIN_WIZARD_DURATION_MS - 20_000 })
  })

  it('passes once the minimum has elapsed', () => {
    expect(checkWizardDuration(0, MIN_WIZARD_DURATION_MS).ok).toBe(true)
  })
})

describe('checkSubmissionDelay', () => {
  it('passes with no previous PR', () => {
    expect(checkSubmissionDelay(null).ok).toBe(true)
  })

  it('blocks a PR right after the last one', () => {
    const now = Date.parse('2026-01-01T00:10:00Z')
    const result = checkSubmissionDelay('2026-01-01T00:08:00Z', now)
    expect(result.ok).toBe(false)
    expect(result.remainingMs).toBe(MIN_SUBMISSION_INTERVAL_MS - 2 * 60_000)
  })

  it('passes once the interval has elapsed', () => {
    const now = Date.parse('2026-01-01T00:10:00Z')
    expect(checkSubmissionDelay('2026-01-01T00:00:00Z', now).ok).toBe(true)
  })
})

describe('clock skew', () => {
  it('never asks to wait longer than the interval, even if this clock is far behind GitHub', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const result = checkSubmissionDelay('2026-01-01T01:00:00Z', now)
    expect(result).toEqual({ ok: false, remainingMs: MIN_SUBMISSION_INTERVAL_MS })
  })

  it('does not block on an unparseable date', () => {
    expect(checkSubmissionDelay('not a date').ok).toBe(true)
  })
})

describe('local submission record', () => {
  it('remembers the last submission per account, case-insensitively', () => {
    localStorage.clear()
    expect(lastRecordedSubmission('Octocat')).toBeNull()
    recordSubmission('Octocat', Date.parse('2026-01-01T00:00:00Z'))
    expect(lastRecordedSubmission('octocat')).toBe('2026-01-01T00:00:00.000Z')
    expect(lastRecordedSubmission('someone-else')).toBeNull()
  })

  it('picks the later of several dates', () => {
    expect(latestDate(null, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 'junk')).toBe('2026-01-02T00:00:00Z')
    expect(latestDate(null, null)).toBeNull()
  })
})

describe('messages', () => {
  it('formats seconds and minutes', () => {
    expect(formatWait(12_400)).toBe('13s')
    expect(formatWait(61_000)).toBe('2m')
  })

  it('builds friendly messages', () => {
    expect(wizardTooFastMessage(30_000)).toContain('30s')
    expect(submissionTooSoonMessage(120_000)).toContain('2m')
  })
})
