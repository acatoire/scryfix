import { describe, expect, it } from 'vitest'
import { makeCard } from '../test-utils/scryfallFixtures'
import { buildReport } from './buildReport'
import { missingImageLanguageWizard } from '../wizard/wizards/missingImageLanguage'
import { validateReport } from './validateReport'
import type { Report } from './types'

const card = makeCard()

function validReport(): Report {
  return buildReport({
    reportId: 'report-1',
    createdAt: '2026-08-07T00:00:00.000Z',
    card,
    wizard: missingImageLanguageWizard,
    answers: { affected_language: 'fr' },
    skipped: {},
  }).report
}

describe('validateReport', () => {
  it('accepts a report built by buildReport()', async () => {
    expect(await validateReport(validReport())).toEqual({ valid: true, errors: [] })
  })

  it('rejects a report missing a required top-level field', async () => {
    const report = validReport()
    // @ts-expect-error deliberately malformed for the test
    delete report.reporter

    const result = await validateReport(report)
    expect(result.valid).toBe(false)
    expect(result.errors.join(' ')).toMatch(/reporter/)
  })

  it('rejects a report with an unknown top-level field (additionalProperties: false)', async () => {
    const result = await validateReport({ ...validReport(), extra_field: 'nope' } as Report)
    expect(result.valid).toBe(false)
    expect(result.errors.join(' ')).toMatch(/must NOT have additional properties/)
  })

  it('rejects a report with the wrong schema_version', async () => {
    const result = await validateReport({ ...validReport(), schema_version: '2.0' } as unknown as Report)
    expect(result.valid).toBe(false)
  })

  it('rejects a fix_files entry that is neither an image nor a url attachment', async () => {
    const report = validReport()
    report.fix_files = [{ type: 'video', path: 'x.mp4' } as never]
    const result = await validateReport(report)
    expect(result.valid).toBe(false)
  })

  it('rejects links that are not absolute http(s) URLs, wherever they sit', async () => {
    const base = validReport()
    const cases: Report[] = [
      { ...base, card: { ...base.card, scryfall_url: 'scryfall.com/card/afc/183' } },
      { ...base, external_refs: [{ source: 'forum', url: 'see the forum' }] },
      { ...base, evidence: [{ type: 'url', value: 'javascript:alert(1)' }] },
      { ...base, fix_files: [{ type: 'url', value: 'https://example.com/a b.png' }] },
    ]
    for (const report of cases) {
      expect((await validateReport(report)).valid).toBe(false)
    }
  })

  it('accepts http(s) links', async () => {
    const report: Report = {
      ...validReport(),
      external_refs: [{ source: 'gatherer.wizards.com', url: 'https://gatherer.wizards.com/card/123' }],
      evidence: [{ type: 'url', value: 'http://example.com/shot.png' }],
    }
    expect((await validateReport(report)).valid).toBe(true)
  })

  it('requires created_at to be an ISO date-time', async () => {
    expect((await validateReport({ ...validReport(), created_at: 'yesterday' })).valid).toBe(false)
    expect((await validateReport({ ...validReport(), created_at: '2026-08-07' })).valid).toBe(false)
    expect((await validateReport({ ...validReport(), created_at: '2026-08-07T10:00:00+02:00' })).valid).toBe(true)
  })

  it('requires an unlisted report to name its set and folder key, and a listed one to leave them null', async () => {
    const base = validReport()
    const unlisted = { is_unlisted: true, set_code: 'woe', collector_number_hash: '0a1b2c3d' }
    expect((await validateReport({ ...base, unlisted })).valid).toBe(true)
    expect((await validateReport({ ...base, unlisted: { ...unlisted, set_code: null } })).valid).toBe(false)
    expect((await validateReport({ ...base, unlisted: { ...unlisted, set_code: '' } })).valid).toBe(false)
    expect((await validateReport({ ...base, unlisted: { ...unlisted, collector_number_hash: 'unknown' } })).valid).toBe(false)
    expect((await validateReport({ ...base, unlisted: { ...unlisted, is_unlisted: false } })).valid).toBe(false)
  })
})
