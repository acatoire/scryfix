import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeCard } from '../test-utils/scryfallFixtures'
import type { Report } from '../report/types'
import StatsDashboard from './StatsDashboard'

vi.mock('../lib/githubRead', () => ({
  listOpenPullRequests: vi.fn(),
  findReportJsonPaths: vi.fn(),
  getRawJson: vi.fn(),
  getStatsHistory: vi.fn(),
  getOpenReportsIndex: vi.fn(),
  isRateLimitError: (err: unknown) => (err as { status?: number } | null)?.status === 403,
  rawFileUrl: (owner: string, repo: string, ref: string, path: string) =>
    `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`,
}))

const { findReportJsonPaths, getOpenReportsIndex, getRawJson, getStatsHistory, listOpenPullRequests } =
  await import('../lib/githubRead')

function makeReport(overrides: Partial<Report> = {}): Report {
  const card = makeCard()
  return {
    schema_version: '1.0',
    report_id: 'report-1',
    created_at: '2026-01-01T00:00:00.000Z',
    error_type: 'missing_image_language',
    card: {
      set: card.set,
      collector_number: card.collector_number,
      scryfall_id: card.id,
      name: card.name,
      lang: card.lang,
      scryfall_url: card.scryfall_uri,
    },
    unlisted: { is_unlisted: false, set_code: null, collector_number_hash: null },
    details: {},
    description: '',
    evidence: [],
    fix_files: [],
    external_refs: [],
    reporter: { github_username: null },
    incomplete: false,
    missing: [],
    ...overrides,
  }
}

describe('StatsDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getStatsHistory).mockResolvedValue([])
    vi.mocked(getOpenReportsIndex).mockResolvedValue(null)
  })

  it('shows a loading state, then no-open-PRs message when there are none', async () => {
    vi.mocked(listOpenPullRequests).mockResolvedValue([])
    render(
      <MemoryRouter>
        <StatsDashboard />
      </MemoryRouter>,
    )
    expect(screen.getByText('Loading open pull requests…')).toBeInTheDocument()
    expect(await screen.findByText('No open reports right now.')).toBeInTheDocument()
  })

  it('lists an open PR, marking it ready when the report is complete', async () => {
    vi.mocked(listOpenPullRequests).mockResolvedValue([
      {
        number: 12,
        title: 'x',
        htmlUrl: 'https://github.com/acatoire/scryfix/pull/12',
        headOwner: 'octocat',
        headRepo: 'scryfix',
        headBranch: 'report-1',
        author: 'octocat',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ])
    vi.mocked(findReportJsonPaths).mockResolvedValue(['reports/afc/183/report-1.json'])
    vi.mocked(getRawJson).mockResolvedValue(makeReport())

    render(
      <MemoryRouter>
        <StatsDashboard />
      </MemoryRouter>,
    )

    expect(await screen.findByTitle('Ready for review')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Review on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/acatoire/scryfix/pull/12',
    )
    expect(screen.getByRole('link', { name: 'Report folder' })).toHaveAttribute(
      'href',
      'https://github.com/octocat/scryfix/tree/report-1/reports/afc/183',
    )
    expect(screen.getByRole('link', { name: 'View in app' })).toHaveAttribute(
      'href',
      '/report?owner=octocat&repo=scryfix&branch=report-1&path=reports%2Fafc%2F183%2Freport-1.json',
    )
  })

  it('marks a PR needing completion with a warning icon', async () => {
    vi.mocked(listOpenPullRequests).mockResolvedValue([
      {
        number: 13,
        title: 'x',
        htmlUrl: 'https://github.com/acatoire/scryfix/pull/13',
        headOwner: 'octocat',
        headRepo: 'scryfix',
        headBranch: 'report-2',
        author: 'octocat',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ])
    vi.mocked(findReportJsonPaths).mockResolvedValue(['reports/afc/183/report-2.json'])
    vi.mocked(getRawJson).mockResolvedValue(makeReport({ incomplete: true, missing: ['fix_files'] }))

    render(
      <MemoryRouter>
        <StatsDashboard />
      </MemoryRouter>,
    )

    expect(await screen.findByTitle('Needs completion — the report is missing required data')).toBeInTheDocument()
  })

  function pr(number: number, overrides: Record<string, string> = {}) {
    return {
      number,
      title: `PR ${number}`,
      htmlUrl: `https://github.com/acatoire/scryfix/pull/${number}`,
      headOwner: 'octocat',
      headRepo: 'scryfix',
      headBranch: `branch-${number}`,
      author: 'octocat',
      createdAt: '2026-01-01T00:00:00Z',
      ...overrides,
    }
  }

  it('leaves out PRs that carry no report.json (code PRs on the app itself)', async () => {
    vi.mocked(listOpenPullRequests).mockResolvedValue([pr(20), pr(21)])
    vi.mocked(findReportJsonPaths).mockImplementation(async (_upstream, number) =>
      number === 21 ? ['reports/afc/183/report-1.json'] : [],
    )
    vi.mocked(getRawJson).mockResolvedValue(makeReport())

    render(
      <MemoryRouter>
        <StatsDashboard />
      </MemoryRouter>,
    )

    expect(await screen.findByTitle('Ready for review')).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(2) // header + PR 21 only
    expect(screen.queryByText('PR 20')).not.toBeInTheDocument()
  })

  it('flags a report that does not match the schema as unreadable instead of crashing', async () => {
    vi.mocked(listOpenPullRequests).mockResolvedValue([pr(22)])
    vi.mocked(findReportJsonPaths).mockResolvedValue(['reports/afc/183/report-1.json'])
    vi.mocked(getRawJson).mockResolvedValue({ hello: 'not a report' })

    render(
      <MemoryRouter>
        <StatsDashboard />
      </MemoryRouter>,
    )

    expect(await screen.findByLabelText('Unreadable report')).toBeInTheDocument()
    expect(screen.getByText('PR 22')).toBeInTheDocument()
    expect(screen.queryByTitle('Ready for review')).not.toBeInTheDocument()
  })

  it("reads the report from the fork's real repo name, which may differ from upstream's", async () => {
    vi.mocked(listOpenPullRequests).mockResolvedValue([pr(23, { headRepo: 'scryfix-1' })])
    vi.mocked(findReportJsonPaths).mockResolvedValue(['reports/afc/183/report-1.json'])
    vi.mocked(getRawJson).mockResolvedValue(makeReport())

    render(
      <MemoryRouter>
        <StatsDashboard />
      </MemoryRouter>,
    )

    expect(await screen.findByTitle('Ready for review')).toBeInTheDocument()
    expect(getRawJson).toHaveBeenCalledWith('octocat', 'scryfix-1', 'branch-23', 'reports/afc/183/report-1.json')
    expect(screen.getByRole('link', { name: 'Report folder' })).toHaveAttribute(
      'href',
      'https://github.com/octocat/scryfix-1/tree/branch-23/reports/afc/183',
    )
    expect(screen.getByRole('link', { name: 'View in app' })).toHaveAttribute(
      'href',
      '/report?owner=octocat&repo=scryfix-1&branch=branch-23&path=reports%2Fafc%2F183%2Freport-1.json',
    )
  })

  function renderDashboard() {
    render(
      <MemoryRouter>
        <StatsDashboard />
      </MemoryRouter>,
    )
  }

  it('takes report paths from the snapshot index instead of asking the API per PR', async () => {
    vi.mocked(listOpenPullRequests).mockResolvedValue([pr(30), pr(31)])
    vi.mocked(getOpenReportsIndex).mockResolvedValue({
      generatedAt: '2026-12-05T03:17:00Z',
      pullRequests: [
        { ...pr(30), reportPath: 'reports/afc/183/report-1.json', reportPaths: ['reports/afc/183/report-1.json'] },
        { ...pr(31), reportPath: null, reportPaths: [] },
      ],
    })
    vi.mocked(getRawJson).mockResolvedValue(makeReport())

    renderDashboard()

    expect(await screen.findByTitle('Ready for review')).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(findReportJsonPaths).not.toHaveBeenCalled()
    expect(screen.queryByText(/showing the list as of/)).not.toBeInTheDocument()
  })

  it('shows the first card of a multi-card report and says how many more there are', async () => {
    vi.mocked(listOpenPullRequests).mockResolvedValue([pr(35), pr(36)])
    vi.mocked(getOpenReportsIndex).mockResolvedValue({
      generatedAt: '2026-12-05T03:17:00Z',
      pullRequests: [
        {
          ...pr(35),
          reportPath: 'reports/afc/183/report-1.json',
          reportPaths: ['reports/afc/183/report-1.json', 'reports/afc/184/report-2.json', 'reports/afc/185/report-3.json'],
        },
      ],
    })
    vi.mocked(findReportJsonPaths).mockResolvedValue(['reports/afc/183/report-1.json', 'reports/afc/184/report-2.json'])
    vi.mocked(getRawJson).mockResolvedValue(makeReport())

    renderDashboard()

    expect(await screen.findByText('+ 2 more cards')).toBeInTheDocument()
    expect(screen.getByText('+ 1 more card')).toBeInTheDocument()
    expect(getRawJson).toHaveBeenCalledWith('octocat', 'scryfix', 'branch-35', 'reports/afc/183/report-1.json')
  })

  it('asks the API only for PRs the index does not know, or knows under another branch', async () => {
    vi.mocked(listOpenPullRequests).mockResolvedValue([pr(40), pr(41), pr(42)])
    vi.mocked(getOpenReportsIndex).mockResolvedValue({
      generatedAt: '2026-12-05T03:17:00Z',
      pullRequests: [
        { ...pr(40), reportPath: 'reports/afc/183/report-1.json', reportPaths: ['reports/afc/183/report-1.json'] },
        { ...pr(41, { headBranch: 'some-other-branch' }), reportPath: 'reports/afc/183/report-1.json', reportPaths: ['reports/afc/183/report-1.json'] },
      ],
    })
    vi.mocked(findReportJsonPaths).mockResolvedValue(['reports/afc/183/report-1.json'])
    vi.mocked(getRawJson).mockResolvedValue(makeReport())

    renderDashboard()

    expect(await screen.findAllByTitle('Ready for review')).toHaveLength(3)
    expect(vi.mocked(findReportJsonPaths).mock.calls.map(([, number]) => number)).toEqual([41, 42])
  })

  it('falls back to the snapshot index, and says so, when the live list cannot be loaded', async () => {
    vi.mocked(listOpenPullRequests).mockRejectedValue({ status: 403, message: 'API rate limit exceeded' })
    vi.mocked(getOpenReportsIndex).mockResolvedValue({
      generatedAt: '2026-12-05T03:17:00Z',
      pullRequests: [
        { ...pr(50), reportPath: 'reports/afc/183/report-1.json', reportPaths: ['reports/afc/183/report-1.json'] },
        { ...pr(51), reportPath: null, reportPaths: [] },
      ],
    })
    vi.mocked(getRawJson).mockResolvedValue(makeReport())

    renderDashboard()

    expect(await screen.findByTitle('Ready for review')).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.getByText(/showing the list as of/)).toBeInTheDocument()
    expect(findReportJsonPaths).not.toHaveBeenCalled()
  })

  it('explains the rate limit when it is hit and there is no index to fall back to', async () => {
    vi.mocked(listOpenPullRequests).mockRejectedValue({ status: 403, message: 'API rate limit exceeded' })

    renderDashboard()

    expect(await screen.findByText(/hourly limit for anonymous requests/)).toBeInTheDocument()
    expect(screen.queryByText('Loading open pull requests…')).not.toBeInTheDocument()
  })

  it('shows an error message when the PR list fails to load', async () => {
    vi.mocked(listOpenPullRequests).mockRejectedValue(new Error('rate limited'))
    render(
      <MemoryRouter>
        <StatsDashboard />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Could not load open pull requests from GitHub.')).toBeInTheDocument()
  })
})
