import { beforeEach, describe, expect, it, vi } from 'vitest'

type Page = { data: unknown[] }
type PagedMethod = (params: object) => Promise<unknown>

// Stand-in for octokit.paginate: calls the method once per page (`page: 1`, `page: 2`, …) until a
// page comes back short or the map function calls done(), like the real one does.
async function paginate(
  method: PagedMethod,
  params: { per_page: number },
  mapFn?: (response: Page, done: () => void) => unknown[],
) {
  const all: unknown[] = []
  let stop = false
  for (let page = 1; !stop; page++) {
    const response = (await method(page === 1 ? params : { ...params, page })) as Page
    all.push(...(mapFn ? mapFn(response, () => (stop = true)) : response.data))
    if (response.data.length < params.per_page) stop = true
  }
  return all
}

const mockOctokit = {
  paginate: vi.fn(paginate),
  pulls: {
    list: vi.fn(),
    listFiles: vi.fn(),
  },
}

vi.mock('@octokit/rest', () => ({
  Octokit: vi.fn().mockImplementation(function Octokit() {
    return mockOctokit
  }),
}))

const originalFetch = global.fetch

const {
  findReportJsonPaths,
  getOpenReportsIndex,
  getRawJson,
  getStatsHistory,
  isRateLimitError,
  listOpenPullRequests,
  rawFileUrl,
} = await import('./githubRead')

const upstream = { owner: 'acatoire', repo: 'scryfix' }

describe('githubRead', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = originalFetch
  })

  describe('listOpenPullRequests', () => {
    it('maps PR list fields, deriving the fork owner from head.repo', async () => {
      mockOctokit.pulls.list.mockResolvedValue({
        data: [
          {
            number: 12,
            title: '[missing_image_language] Cold-Eyed Selkie (AFC #183)',
            html_url: 'https://github.com/acatoire/scryfix/pull/12',
            head: { ref: 'report-1', label: 'octocat:report-1', repo: { name: 'scryfix-1', owner: { login: 'octocat' } } },
            user: { login: 'octocat' },
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
      })

      const result = await listOpenPullRequests(upstream)

      expect(mockOctokit.pulls.list).toHaveBeenCalledWith({
        owner: 'acatoire',
        repo: 'scryfix',
        state: 'open',
        per_page: 100,
      })
      expect(result).toEqual([
        {
          number: 12,
          title: '[missing_image_language] Cold-Eyed Selkie (AFC #183)',
          htmlUrl: 'https://github.com/acatoire/scryfix/pull/12',
          headOwner: 'octocat',
          headRepo: 'scryfix-1',
          headBranch: 'report-1',
          author: 'octocat',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ])
    })

    it('falls back to parsing head.label when head.repo is missing (deleted fork)', async () => {
      mockOctokit.pulls.list.mockResolvedValue({
        data: [
          {
            number: 13,
            title: 'x',
            html_url: 'https://github.com/acatoire/scryfix/pull/13',
            head: { ref: 'report-2', label: 'ghost:report-2', repo: null },
            user: null,
            created_at: '2026-01-02T00:00:00Z',
          },
        ],
      })

      const [result] = await listOpenPullRequests(upstream)
      expect(result.headOwner).toBe('ghost')
      expect(result.author).toBeNull()
    })
  })

  describe('pagination', () => {
    const prPage = (count: number, start: number) =>
      Array.from({ length: count }, (_, i) => ({
        number: start + i,
        title: 't',
        html_url: 'u',
        head: { ref: 'b', label: 'o:b', repo: { name: 'scryfix', owner: { login: 'o' } } },
        user: { login: 'o' },
        created_at: '2026-01-01T00:00:00Z',
      }))

    it('lists open PRs beyond the first page of 100', async () => {
      mockOctokit.pulls.list.mockResolvedValueOnce({ data: prPage(100, 1) }).mockResolvedValueOnce({ data: prPage(3, 101) })
      const prs = await listOpenPullRequests(upstream)
      expect(prs).toHaveLength(103)
      expect(mockOctokit.pulls.list).toHaveBeenCalledTimes(2)
    })

    it('collects every report.json across all pages of changed files', async () => {
      const filler = Array.from({ length: 100 }, (_, i) => ({ filename: `reports/afc/183/img_${i}.png` }))
      mockOctokit.pulls.listFiles
        .mockResolvedValueOnce({ data: [{ filename: 'reports/afc/183/report-1.json' }, ...filler.slice(1)] })
        .mockResolvedValueOnce({ data: [{ filename: 'reports/afc/184/report-2.json' }] })
      expect(await findReportJsonPaths(upstream, 12)).toEqual([
        'reports/afc/183/report-1.json',
        'reports/afc/184/report-2.json',
      ])
      expect(mockOctokit.pulls.listFiles).toHaveBeenCalledTimes(2)
    })
  })

  describe('findReportJsonPaths', () => {
    it('returns the reports/**.json files changed by the PR', async () => {
      mockOctokit.pulls.listFiles.mockResolvedValue({
        data: [
          { filename: 'reports/afc/183/report-1_fix_1.png' },
          { filename: 'reports/afc/183/report-1.json' },
          { filename: 'scryfix/package.json' },
        ],
      })

      expect(await findReportJsonPaths(upstream, 12)).toEqual(['reports/afc/183/report-1.json'])
      expect(mockOctokit.pulls.listFiles).toHaveBeenCalledWith({
        owner: 'acatoire',
        repo: 'scryfix',
        pull_number: 12,
        per_page: 100,
      })
    })

    it('returns nothing when the PR touches no reports/*.json file', async () => {
      mockOctokit.pulls.listFiles.mockResolvedValue({ data: [{ filename: 'README.md' }] })
      expect(await findReportJsonPaths(upstream, 12)).toEqual([])
    })
  })

  describe('rawFileUrl / getRawJson', () => {
    it('builds a raw.githubusercontent.com URL', () => {
      expect(rawFileUrl('acatoire', 'scryfix', 'report-1', 'reports/afc/183/report-1.json')).toBe(
        'https://raw.githubusercontent.com/acatoire/scryfix/report-1/reports/afc/183/report-1.json',
      )
    })

    it('fetches and parses JSON from the raw URL', async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ hello: 'world' }) })
      const result = await getRawJson('acatoire', 'scryfix', 'main', 'stats/history.json')
      expect(result).toEqual({ hello: 'world' })
    })

    it('throws when the raw fetch is not ok', async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 })
      await expect(getRawJson('acatoire', 'scryfix', 'main', 'missing.json')).rejects.toThrow('404')
    })
  })

  describe('getStatsHistory', () => {
    it('returns the parsed history array', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [{ date: '2026-01-01', open_prs: 1, image_count: 2, repo_size_bytes: 300 }],
      })
      const history = await getStatsHistory(upstream)
      expect(global.fetch).toHaveBeenCalledWith('https://raw.githubusercontent.com/acatoire/scryfix/stats/history.json')
      expect(history).toEqual([{ date: '2026-01-01', open_prs: 1, image_count: 2, repo_size_bytes: 300 }])
    })

    it('returns an empty array when the history file does not exist yet', async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 })
      expect(await getStatsHistory(upstream)).toEqual([])
    })
  })

  describe('getOpenReportsIndex', () => {
    const entry = {
      number: 12,
      title: '[missing_image_language] Cold-Eyed Selkie (AFC #183)',
      html_url: 'https://github.com/acatoire/scryfix/pull/12',
      head_owner: 'octocat',
      head_repo: 'scryfix-1',
      head_branch: 'report-1',
      author: 'octocat',
      created_at: '2026-01-01T00:00:00Z',
      report_path: 'reports/afc/183/report-1.json',
    }

    it('reads open-reports.json off the stats branch and maps its entries', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ generated_at: '2026-12-05T03:17:00Z', pull_requests: [entry] }),
      })
      const index = await getOpenReportsIndex(upstream)
      expect(global.fetch).toHaveBeenCalledWith(
        'https://raw.githubusercontent.com/acatoire/scryfix/stats/open-reports.json',
      )
      expect(index).toEqual({
        generatedAt: '2026-12-05T03:17:00Z',
        pullRequests: [
          {
            number: 12,
            title: '[missing_image_language] Cold-Eyed Selkie (AFC #183)',
            htmlUrl: 'https://github.com/acatoire/scryfix/pull/12',
            headOwner: 'octocat',
            headRepo: 'scryfix-1',
            headBranch: 'report-1',
            author: 'octocat',
            createdAt: '2026-01-01T00:00:00Z',
            reportPath: 'reports/afc/183/report-1.json',
            reportPaths: ['reports/afc/183/report-1.json'],
          },
        ],
      })
    })

    it('reads every report path of a multi-card report, when the index lists them', async () => {
      const report_paths = ['reports/afc/183/report-1.json', 'reports/afc/184/report-2.json', 7]
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ generated_at: '2026-12-05T03:17:00Z', pull_requests: [{ ...entry, report_paths }] }),
      })
      const index = await getOpenReportsIndex(upstream)
      expect(index?.pullRequests[0].reportPaths).toEqual(['reports/afc/183/report-1.json', 'reports/afc/184/report-2.json'])
    })

    it('drops entries that are malformed or whose fork is gone', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          generated_at: '2026-12-05T03:17:00Z',
          pull_requests: [
            { ...entry, number: 1, report_path: null },
            { ...entry, number: 2, head_owner: null, head_repo: null },
            { ...entry, number: 'three' },
            'nonsense',
          ],
        }),
      })
      const index = await getOpenReportsIndex(upstream)
      expect(index?.pullRequests.map((pr) => [pr.number, pr.reportPath])).toEqual([[1, null]])
    })

    it('returns null when the file is missing or not an index', async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 })
      expect(await getOpenReportsIndex(upstream)).toBeNull()
      global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => [] })
      expect(await getOpenReportsIndex(upstream)).toBeNull()
    })
  })

  describe('isRateLimitError', () => {
    it('recognises primary and secondary rate-limit responses', () => {
      expect(isRateLimitError({ status: 429, message: 'Too Many Requests' })).toBe(true)
      expect(isRateLimitError({ status: 403, message: 'API rate limit exceeded for 1.2.3.4.' })).toBe(true)
      expect(
        isRateLimitError({ status: 403, message: 'Forbidden', response: { headers: { 'x-ratelimit-remaining': '0' } } }),
      ).toBe(true)
    })

    it('does not mistake other failures for a rate limit', () => {
      expect(isRateLimitError({ status: 403, message: 'Resource not accessible' })).toBe(false)
      expect(isRateLimitError({ status: 404, message: 'Not Found' })).toBe(false)
      expect(isRateLimitError(new Error('network down'))).toBe(false)
      expect(isRateLimitError(null)).toBe(false)
    })
  })
})
