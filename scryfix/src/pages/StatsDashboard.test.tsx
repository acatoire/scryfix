import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeCard } from '../test-utils/scryfallFixtures'
import type { Report } from '../report/types'
import StatsDashboard from './StatsDashboard'

vi.mock('../lib/githubRead', () => ({
  listOpenPullRequests: vi.fn(),
  findReportJsonPath: vi.fn(),
  getRawJson: vi.fn(),
  getStatsHistory: vi.fn(),
  rawFileUrl: (owner: string, repo: string, ref: string, path: string) =>
    `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`,
}))

const { findReportJsonPath, getRawJson, getStatsHistory, listOpenPullRequests } = await import('../lib/githubRead')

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
    vi.mocked(findReportJsonPath).mockResolvedValue('reports/afc/183/report-1.json')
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
    vi.mocked(findReportJsonPath).mockResolvedValue('reports/afc/183/report-2.json')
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
    vi.mocked(findReportJsonPath).mockImplementation(async (_upstream, number) =>
      number === 21 ? 'reports/afc/183/report-1.json' : null,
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
    vi.mocked(findReportJsonPath).mockResolvedValue('reports/afc/183/report-1.json')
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
    vi.mocked(findReportJsonPath).mockResolvedValue('reports/afc/183/report-1.json')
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
