import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getContent, getOpenReportsIndex, listOpenPullRequests, findReportJsonPaths } = vi.hoisted(() => ({
  getContent: vi.fn(),
  getOpenReportsIndex: vi.fn(),
  listOpenPullRequests: vi.fn(),
  findReportJsonPaths: vi.fn(),
}))

vi.mock('@octokit/rest', () => ({
  Octokit: class {
    repos = { getContent }
  },
}))

vi.mock('./githubRead', () => ({
  getOpenReportsIndex,
  listOpenPullRequests,
  findReportJsonPaths,
  rawFileUrl: (owner: string, repo: string, ref: string, path: string) =>
    `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`,
}))

import {
  findMergedReports,
  findMergedUnlistedReports,
  findOpenReports,
  findRelatedReports,
  findRelatedUnlistedReports,
} from './duplicates'

const upstream = { owner: 'o', repo: 'r' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => ({ error_type: 'missing_image_language' }) })),
  )
})

describe('findMergedReports', () => {
  it('lists json files in the card folder with their error type', async () => {
    getContent.mockResolvedValue({
      data: [
        { name: 'a.json', type: 'file', html_url: 'https://gh/a.json' },
        { name: 'a_fix_1.png', type: 'file', html_url: 'https://gh/a.png' },
      ],
    })
    const result = await findMergedReports(upstream, 'woe', '287')
    expect(result).toEqual([
      {
        status: 'merged',
        title: 'a.json',
        url: 'https://gh/a.json',
        errorType: 'missing_image_language',
        prNumber: null,
      },
    ])
  })

  it('treats a 404 folder as no reports', async () => {
    getContent.mockRejectedValue({ status: 404 })
    expect(await findMergedReports(upstream, 'woe', '287')).toEqual([])
  })

  it('rethrows other errors', async () => {
    getContent.mockRejectedValue({ status: 500 })
    await expect(findMergedReports(upstream, 'woe', '287')).rejects.toEqual({ status: 500 })
  })

  it('falls back to a null error type when the raw file cannot be read', async () => {
    getContent.mockResolvedValue({ data: [{ name: 'a.json', type: 'file', html_url: 'u' }] })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    expect((await findMergedReports(upstream, 'woe', '287'))[0].errorType).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('net'))))
    expect((await findMergedReports(upstream, 'woe', '287'))[0].errorType).toBeNull()
  })

  it('returns nothing when the path is a file, not a folder', async () => {
    getContent.mockResolvedValue({ data: { name: 'x' } })
    expect(await findMergedReports(upstream, 'woe', '287')).toEqual([])
  })
})

describe('findMergedUnlistedReports', () => {
  it('lists key folders of the set', async () => {
    getContent.mockResolvedValue({
      data: [
        { name: 'abc123', type: 'dir', html_url: 'https://gh/abc123' },
        { name: 'README.md', type: 'file', html_url: 'x' },
      ],
    })
    const result = await findMergedUnlistedReports(upstream, 'xyz')
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ status: 'merged', title: '_unlisted/xyz/abc123' })
  })
})

function pr(number: number, title = `PR ${number}`) {
  return {
    number,
    title,
    htmlUrl: `https://gh/pull/${number}`,
    headOwner: 'octocat',
    headRepo: 'r',
    headBranch: `branch-${number}`,
    author: 'octocat',
    createdAt: '2026-01-01T00:00:00Z',
  }
}

describe('findOpenReports', () => {
  it('matches open PRs by report folder using the snapshot index, without any per-PR request', async () => {
    listOpenPullRequests.mockResolvedValue([pr(1, '[missing_image_language] A'), pr(2), pr(3)])
    getOpenReportsIndex.mockResolvedValue({
      generatedAt: '2026-12-05T03:17:00Z',
      pullRequests: [
        { ...pr(1), reportPath: 'reports/woe/287/x.json', reportPaths: ['reports/woe/287/x.json'] },
        { ...pr(2), reportPath: 'reports/woe/28/y.json', reportPaths: ['reports/woe/28/y.json'] },
        { ...pr(3), reportPath: null, reportPaths: [] },
      ],
    })

    const result = await findOpenReports(upstream, 'reports/woe/287/')

    expect(result).toEqual([
      {
        status: 'open',
        title: '[missing_image_language] A',
        url: 'https://gh/pull/1',
        errorType: 'missing_image_language',
        prNumber: 1,
      },
    ])
    expect(findReportJsonPaths).not.toHaveBeenCalled()
  })

  it('inspects only the PRs opened since the snapshot, and survives one that cannot be read', async () => {
    listOpenPullRequests.mockResolvedValue([pr(1), pr(2), pr(3)])
    getOpenReportsIndex.mockResolvedValue({
      generatedAt: '2026-12-05T03:17:00Z',
      pullRequests: [{ ...pr(1), reportPath: 'reports/woe/287/x.json', reportPaths: ['reports/woe/287/x.json'] }],
    })
    findReportJsonPaths.mockImplementation(async (_upstream: unknown, number: number) => {
      if (number === 2) throw new Error('rate limited')
      return ['reports/woe/287/z.json']
    })

    const result = await findOpenReports(upstream, 'reports/woe/287/')

    expect(result.map((r) => r.prNumber)).toEqual([1, 3])
    expect(findReportJsonPaths).toHaveBeenCalledTimes(2)
  })

  it('finds a card that is not the first one of a multi-card report', async () => {
    listOpenPullRequests.mockResolvedValue([pr(1), pr(2)])
    getOpenReportsIndex.mockResolvedValue({
      generatedAt: '2026-12-05T03:17:00Z',
      pullRequests: [
        {
          ...pr(1),
          reportPath: 'reports/woe/12/a.json',
          reportPaths: ['reports/woe/12/a.json', 'reports/woe/287/b.json'],
        },
      ],
    })
    findReportJsonPaths.mockResolvedValue(['reports/woe/13/c.json', 'reports/woe/287/d.json'])

    const result = await findOpenReports(upstream, 'reports/woe/287/')

    expect(result.map((r) => r.prNumber)).toEqual([1, 2])
  })

  it('finds an unlisted report by its folder, whatever its title says', async () => {
    listOpenPullRequests.mockResolvedValue([pr(5, '[unlisted_printing] Cold-Eyed Selkie (AFC #183)')])
    getOpenReportsIndex.mockResolvedValue({
      generatedAt: '2026-12-05T03:17:00Z',
      pullRequests: [{ ...pr(5), reportPath: 'reports/_unlisted/xyz/0a1b2c3d/r.json', reportPaths: ['reports/_unlisted/xyz/0a1b2c3d/r.json'] }],
    })

    expect(await findOpenReports(upstream, 'reports/_unlisted/xyz/')).toHaveLength(1)
    expect(await findOpenReports(upstream, 'reports/_unlisted/afc/')).toHaveLength(0)
  })

  it('falls back to the snapshot when the live PR list is unavailable', async () => {
    listOpenPullRequests.mockRejectedValue({ status: 403, message: 'API rate limit exceeded' })
    getOpenReportsIndex.mockResolvedValue({
      generatedAt: '2026-12-05T03:17:00Z',
      pullRequests: [{ ...pr(1), reportPath: 'reports/woe/287/x.json', reportPaths: ['reports/woe/287/x.json'] }],
    })
    expect(await findOpenReports(upstream, 'reports/woe/287/')).toHaveLength(1)
  })

  it('fails when neither the live list nor the snapshot is available', async () => {
    listOpenPullRequests.mockRejectedValue(new Error('offline'))
    getOpenReportsIndex.mockResolvedValue(null)
    await expect(findOpenReports(upstream, 'reports/woe/287/')).rejects.toThrow('offline')
  })

  it('leaves error type null when the title has no tag', async () => {
    listOpenPullRequests.mockResolvedValue([pr(3, 'plain')])
    getOpenReportsIndex.mockResolvedValue(null)
    findReportJsonPaths.mockResolvedValue(['reports/woe/287/x.json'])
    expect((await findOpenReports(upstream, 'reports/woe/287/'))[0].errorType).toBeNull()
  })
})

describe('combined lookups', () => {
  beforeEach(() => {
    getOpenReportsIndex.mockResolvedValue(null)
  })

  it('puts open PRs before merged reports', async () => {
    getContent.mockResolvedValue({ data: [{ name: 'a.json', type: 'file', html_url: 'u' }] })
    listOpenPullRequests.mockResolvedValue([pr(1)])
    findReportJsonPaths.mockResolvedValue(['reports/woe/287/x.json'])
    const result = await findRelatedReports(upstream, 'woe', '287')
    expect(result.map((r) => r.status)).toEqual(['open', 'merged'])
  })

  it('finds unlisted reports for a set', async () => {
    getContent.mockResolvedValue({ data: [{ name: 'k', type: 'dir', html_url: 'u' }] })
    listOpenPullRequests.mockResolvedValue([pr(5)])
    findReportJsonPaths.mockResolvedValue(['reports/_unlisted/xyz/k/r.json'])
    const result = await findRelatedUnlistedReports(upstream, 'xyz')
    expect(result).toHaveLength(2)
  })

  it('still shows the open PRs when the merged-reports lookup is rate-limited, and the reverse', async () => {
    getContent.mockRejectedValue({ status: 403, message: 'API rate limit exceeded' })
    listOpenPullRequests.mockResolvedValue([pr(1)])
    findReportJsonPaths.mockResolvedValue(['reports/woe/287/x.json'])
    expect((await findRelatedReports(upstream, 'woe', '287')).map((r) => r.status)).toEqual(['open'])

    getContent.mockResolvedValue({ data: [{ name: 'a.json', type: 'file', html_url: 'u' }] })
    listOpenPullRequests.mockRejectedValue(new Error('offline'))
    expect((await findRelatedReports(upstream, 'woe', '287')).map((r) => r.status)).toEqual(['merged'])
  })

  it('fails only when both lookups fail', async () => {
    getContent.mockRejectedValue({ status: 403, message: 'API rate limit exceeded' })
    listOpenPullRequests.mockRejectedValue(new Error('offline'))
    await expect(findRelatedReports(upstream, 'woe', '287')).rejects.toBeDefined()
  })
})
