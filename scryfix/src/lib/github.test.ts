import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Report } from '../report/types'
import type { GitHubAuth } from './githubAuth'

const mockOctokit = {
  repos: {
    createFork: vi.fn(),
    get: vi.fn(),
  },
  git: {
    getRef: vi.fn(),
    getCommit: vi.fn(),
    createBlob: vi.fn(),
    createTree: vi.fn(),
    createCommit: vi.fn(),
    createRef: vi.fn(),
    updateRef: vi.fn(),
  },
  pulls: {
    create: vi.fn(),
    list: vi.fn(),
  },
  reactions: {
    createForIssue: vi.fn(),
  },
  issues: {
    createComment: vi.fn(),
  },
}

vi.mock('@octokit/rest', () => ({
  Octokit: vi.fn().mockImplementation(function Octokit() {
    return mockOctokit
  }),
}))

const {
  GitHubClientError,
  buildBatchPrBody,
  buildPrBody,
  confirmOpenReport,
  describeGitHubError,
  getLastReportDate,
  submitReport,
  submitReports,
} =
  await import('./github')

function authWith(token: string | null): GitHubAuth {
  return { getToken: () => token, setToken: vi.fn() }
}

const report: Report = {
  schema_version: '1.0',
  report_id: 'report-1',
  created_at: '2026-01-01T00:00:00.000Z',
  error_type: 'missing_image_language',
  card: {
    set: 'afc',
    collector_number: '183',
    scryfall_id: 'card-1',
    name: 'Cold-Eyed Selkie',
    lang: 'fr',
    scryfall_url: 'https://scryfall.com/card/afc/183',
  },
  unlisted: { is_unlisted: false, set_code: null, collector_number_hash: null },
  details: {},
  description: 'Missing french image',
  evidence: [],
  fix_files: [],
  external_refs: [],
  reporter: { github_username: null },
  incomplete: false,
  missing: [],
}

describe('submitReport', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockOctokit.repos.createFork.mockResolvedValue({
      data: { owner: { login: 'me' }, name: 'scryfix-reports' },
    })
    mockOctokit.repos.get.mockResolvedValue({ data: { default_branch: 'main' } })
    mockOctokit.git.getRef.mockResolvedValue({ data: { object: { sha: 'base-sha' } } })
    mockOctokit.git.createRef.mockResolvedValue({ data: {} })
    mockOctokit.git.getCommit.mockResolvedValue({ data: { tree: { sha: 'base-tree-sha' } } })
    let blobCount = 0
    mockOctokit.git.createBlob.mockImplementation(() => Promise.resolve({ data: { sha: `blob-${++blobCount}` } }))
    mockOctokit.git.createTree.mockResolvedValue({ data: { sha: 'new-tree-sha' } })
    mockOctokit.git.createCommit.mockResolvedValue({ data: { sha: 'new-commit-sha' } })
    mockOctokit.pulls.create.mockResolvedValue({
      data: { html_url: 'https://github.com/org/scryfix-reports/pull/1', number: 1 },
    })
  })

  it('throws when not signed in', async () => {
    await expect(
      submitReport({
        auth: authWith(null),
        upstream: { owner: 'org', repo: 'scryfix-reports' },
        report,
        files: [],
      }),
    ).rejects.toThrow(GitHubClientError)
  })

  it('forks, commits the report and its files as one commit, and opens a PR', async () => {
    const file = new File(['pixels'], 'fix.png', { type: 'image/png' })
    const result = await submitReport({
      auth: authWith('token'),
      upstream: { owner: 'org', repo: 'scryfix-reports' },
      report,
      files: [{ path: 'report-1_fix_1.png', file }],
    })

    expect(mockOctokit.repos.createFork).toHaveBeenCalledWith({ owner: 'org', repo: 'scryfix-reports' })
    expect(mockOctokit.git.getCommit).toHaveBeenCalledWith({
      owner: 'me',
      repo: 'scryfix-reports',
      commit_sha: 'base-sha',
    })
    expect(mockOctokit.git.createBlob).toHaveBeenCalledTimes(2)
    expect(mockOctokit.git.createBlob).toHaveBeenNthCalledWith(1, {
      owner: 'me',
      repo: 'scryfix-reports',
      content: btoa(JSON.stringify(report, null, 2)),
      encoding: 'base64',
    })
    expect(mockOctokit.git.createBlob).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ content: btoa('pixels'), encoding: 'base64' }),
    )
    expect(mockOctokit.git.createTree).toHaveBeenCalledWith({
      owner: 'me',
      repo: 'scryfix-reports',
      base_tree: 'base-tree-sha',
      tree: [
        { path: 'reports/afc/183/report-1.json', mode: '100644', type: 'blob', sha: 'blob-1' },
        { path: 'reports/afc/183/report-1_fix_1.png', mode: '100644', type: 'blob', sha: 'blob-2' },
      ],
    })
    expect(mockOctokit.git.createCommit).toHaveBeenCalledTimes(1)
    expect(mockOctokit.git.createCommit).toHaveBeenCalledWith({
      owner: 'me',
      repo: 'scryfix-reports',
      message: 'Add report report-1 for Cold-Eyed Selkie',
      tree: 'new-tree-sha',
      parents: ['base-sha'],
    })
    expect(mockOctokit.git.createRef).toHaveBeenCalledWith({
      owner: 'me',
      repo: 'scryfix-reports',
      ref: 'refs/heads/report-1',
      sha: 'new-commit-sha',
    })
    expect(mockOctokit.pulls.create).toHaveBeenCalledWith({
      owner: 'org',
      repo: 'scryfix-reports',
      base: 'main',
      head: 'me:report-1',
      title: '[missing_image_language] Cold-Eyed Selkie (AFC #183)',
      body: expect.stringContaining('Missing french image'),
    })
    expect(result).toEqual({ prUrl: 'https://github.com/org/scryfix-reports/pull/1', prNumber: 1 })
  })

  it('moves the branch onto the new commit when a previous attempt already created it', async () => {
    mockOctokit.git.createRef.mockRejectedValue({ status: 422, message: 'Reference already exists' })
    mockOctokit.git.updateRef.mockResolvedValue({ data: {} })

    const result = await submitReport({
      auth: authWith('token'),
      upstream: { owner: 'org', repo: 'scryfix-reports' },
      report,
      files: [],
    })

    expect(mockOctokit.git.updateRef).toHaveBeenCalledWith({
      owner: 'me',
      repo: 'scryfix-reports',
      ref: 'heads/report-1',
      sha: 'new-commit-sha',
      force: true,
    })
    expect(result.prNumber).toBe(1)
  })

  it('does not swallow a branch-creation failure that is not "already exists"', async () => {
    mockOctokit.git.createRef.mockRejectedValue({ status: 403, message: 'Resource not accessible' })

    await expect(
      submitReport({ auth: authWith('token'), upstream: { owner: 'org', repo: 'scryfix-reports' }, report, files: [] }),
    ).rejects.toMatchObject({ status: 403 })
    expect(mockOctokit.git.updateRef).not.toHaveBeenCalled()
  })

  it('leaves no branch behind when building the commit fails', async () => {
    mockOctokit.git.createBlob.mockRejectedValue({ status: 500, message: 'Server Error' })

    await expect(
      submitReport({ auth: authWith('token'), upstream: { owner: 'org', repo: 'scryfix-reports' }, report, files: [] }),
    ).rejects.toMatchObject({ status: 500 })
    expect(mockOctokit.git.createRef).not.toHaveBeenCalled()
    expect(mockOctokit.pulls.create).not.toHaveBeenCalled()
  })

  it('routes unlisted reports under reports/_unlisted/{set}/{key}', async () => {
    await submitReport({
      auth: authWith('token'),
      upstream: { owner: 'org', repo: 'scryfix-reports' },
      report: {
        ...report,
        unlisted: { is_unlisted: true, set_code: 'ttl', collector_number_hash: 'abcd1234' },
      },
      files: [],
    })

    expect(mockOctokit.git.createTree).toHaveBeenCalledWith(
      expect.objectContaining({
        tree: [expect.objectContaining({ path: 'reports/_unlisted/ttl/abcd1234/report-1.json' })],
      }),
    )
  })

  it('fails at once, without retrying, when the ref lookup is refused for another reason', async () => {
    mockOctokit.git.getRef.mockRejectedValue({ status: 403, message: 'Resource not accessible by personal access token' })

    await expect(
      submitReport({ auth: authWith('token'), upstream: { owner: 'org', repo: 'scryfix-reports' }, report, files: [] }),
    ).rejects.toMatchObject({ status: 403 })
    expect(mockOctokit.git.getRef).toHaveBeenCalledTimes(1)
  })

  it('retries fetching the default branch ref while a new fork is still cloning', async () => {
    mockOctokit.git.getRef
      .mockRejectedValueOnce({ status: 404, message: 'Not Found' })
      .mockResolvedValueOnce({ data: { object: { sha: 'base-sha' } } })
    vi.stubGlobal('setTimeout', (fn: () => void) => {
      fn()
      return 0 as unknown as ReturnType<typeof setTimeout>
    })

    try {
      const result = await submitReport({
        auth: authWith('token'),
        upstream: { owner: 'org', repo: 'scryfix-reports' },
        report,
        files: [],
      })
      expect(mockOctokit.git.getRef).toHaveBeenCalledTimes(2)
      expect(result.prNumber).toBe(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('getLastReportDate', () => {
  const upstream = { owner: 'org', repo: 'scryfix-reports' }
  const pr = (login: string, title: string, created_at: string) => ({ user: { login }, title, created_at })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("returns the newest report PR of the account, skipping other authors and the account's code PRs", async () => {
    mockOctokit.pulls.list.mockResolvedValue({
      data: [
        pr('someone', '[missing_image_language] A (AFC #1)', '2026-01-05T00:00:00Z'),
        pr('Octocat', 'fix: typo in the readme', '2026-01-04T00:00:00Z'),
        pr('Octocat', '[missing_image_language] B (AFC #2)', '2026-01-03T00:00:00Z'),
        pr('octocat', '[missing_image_language] C (AFC #3)', '2026-01-02T00:00:00Z'),
      ],
    })

    expect(await getLastReportDate(authWith('token'), upstream, 'octocat')).toBe('2026-01-03T00:00:00Z')
    expect(mockOctokit.pulls.list).toHaveBeenCalledWith({
      owner: 'org',
      repo: 'scryfix-reports',
      state: 'all',
      sort: 'created',
      direction: 'desc',
      per_page: 100,
    })
  })

  it('returns null when the account has no report PR', async () => {
    mockOctokit.pulls.list.mockResolvedValue({ data: [pr('someone', '[x] A', '2026-01-05T00:00:00Z')] })
    expect(await getLastReportDate(authWith('token'), upstream, 'octocat')).toBeNull()
  })

  it('refuses to run signed out', async () => {
    await expect(getLastReportDate(authWith(null), upstream, 'octocat')).rejects.toThrow(GitHubClientError)
  })
})

describe('buildPrBody', () => {
  it('includes the card, Scryfall link, and description', () => {
    const body = buildPrBody(report)
    expect(body).toContain('Cold-Eyed Selkie')
    expect(body).toContain('AFC #183')
    expect(body).toContain('Scryfall: https://scryfall.com/card/afc/183')
    expect(body).toContain('Missing french image')
  })

  it('lists evidence, fix, and external reference links when present', () => {
    const body = buildPrBody({
      ...report,
      evidence: [{ type: 'url', value: 'https://example.com/evidence' }],
      fix_files: [{ type: 'url', value: 'https://example.com/fix' }],
      external_refs: [{ source: 'Gatherer', url: 'https://gatherer.wizards.com/x' }],
    })
    expect(body).toContain('https://example.com/evidence')
    expect(body).toContain('https://example.com/fix')
    expect(body).toContain('[Gatherer](https://gatherer.wizards.com/x)')
  })

  it('flags an incomplete report with what is missing', () => {
    const body = buildPrBody({ ...report, incomplete: true, missing: ['fix_files'] })
    expect(body).toContain('Incomplete report')
    expect(body).toContain('fix_files')
  })

  it('falls back to a placeholder when there is no description', () => {
    const body = buildPrBody({ ...report, description: '' })
    expect(body).toContain('_No description provided._')
  })
})

describe('describeGitHubError', () => {
  it('passes a GitHubClientError message straight through', () => {
    const info = describeGitHubError(new GitHubClientError('Not signed in to GitHub.'))
    expect(info).toEqual({ message: 'Not signed in to GitHub.', detail: 'Not signed in to GitHub.' })
  })

  it('formats an Octokit-shaped error using the GitHub API response body, never the request', () => {
    const info = describeGitHubError({
      name: 'HttpError',
      status: 404,
      message: 'Not Found',
      request: { headers: { authorization: 'token super-secret-pat' } },
      response: {
        status: 404,
        url: 'https://api.github.com/repos/acatoire/scryfix-reports/forks',
        data: { message: 'Not Found', documentation_url: 'https://docs.github.com/rest/repos/forks' },
      },
    })
    expect(info.message).toBe('GitHub API error 404: Not Found')
    expect(info.detail).not.toContain('super-secret-pat')
    expect(info.detail).toContain('documentation_url')
  })

  it('falls back to the error message and stack for a plain Error', () => {
    const info = describeGitHubError(new Error('network down'))
    expect(info.message).toBe('Could not submit to GitHub: network down')
    expect(info.detail).toContain('network down')
  })

  it('falls back to a generic message for a non-Error thrown value', () => {
    const info = describeGitHubError('nope')
    expect(info).toEqual({ message: 'Could not submit to GitHub.', detail: 'nope' })
  })
})

describe('submitReports (multi-card)', () => {
  const upstream = { owner: 'org', repo: 'scryfix-reports' }

  beforeEach(() => {
    vi.clearAllMocks()
    mockOctokit.repos.createFork.mockResolvedValue({ data: { owner: { login: 'me' }, name: 'scryfix-reports' } })
    mockOctokit.repos.get.mockResolvedValue({ data: { default_branch: 'main' } })
    mockOctokit.git.getRef.mockResolvedValue({ data: { object: { sha: 'base-sha' } } })
    mockOctokit.git.getCommit.mockResolvedValue({ data: { tree: { sha: 'base-tree-sha' } } })
    let blobCount = 0
    mockOctokit.git.createBlob.mockImplementation(() => Promise.resolve({ data: { sha: `blob-${++blobCount}` } }))
    mockOctokit.git.createTree.mockResolvedValue({ data: { sha: 'new-tree-sha' } })
    mockOctokit.git.createCommit.mockResolvedValue({ data: { sha: 'new-commit-sha' } })
    mockOctokit.git.createRef.mockResolvedValue({})
    mockOctokit.pulls.create.mockResolvedValue({ data: { html_url: 'https://github.com/x/pull/9', number: 9 } })
  })

  it('bundles several report folders into one commit, one branch and one PR', async () => {
    const second = { ...report, report_id: 'report-2', card: { ...report.card, collector_number: '184', name: 'Other' } }
    const image = new File(['pixels'], 'fix.png', { type: 'image/png' })
    const result = await submitReports({
      auth: authWith('token'),
      upstream,
      reports: [
        { report, files: [] },
        { report: second, files: [{ path: 'report-2_fix_1.png', file: image }] },
      ],
    })

    expect(mockOctokit.git.createTree).toHaveBeenCalledTimes(1)
    const tree = mockOctokit.git.createTree.mock.calls[0][0].tree as { path: string }[]
    expect(tree.map((entry) => entry.path)).toEqual([
      'reports/afc/183/report-1.json',
      'reports/afc/184/report-2.json',
      'reports/afc/184/report-2_fix_1.png',
    ])
    expect(mockOctokit.git.createCommit).toHaveBeenCalledTimes(1)
    expect(mockOctokit.git.createCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Add 2 reports (missing_image_language), starting with Cold-Eyed Selkie',
        parents: ['base-sha'],
      }),
    )
    // The branch is named after the first report and only appears once the commit exists.
    expect(mockOctokit.git.createRef).toHaveBeenCalledTimes(1)
    expect(mockOctokit.git.createRef).toHaveBeenCalledWith(
      expect.objectContaining({ ref: 'refs/heads/report-1', sha: 'new-commit-sha' }),
    )
    expect(mockOctokit.pulls.create).toHaveBeenCalledTimes(1)
    expect(mockOctokit.pulls.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: '[missing_image_language] 2 cards: Cold-Eyed Selkie, Other' }),
    )
    expect(result.prNumber).toBe(9)
  })

  it('truncates the card list in the title for large batches', async () => {
    const many = ['A', 'B', 'C', 'D'].map((name, i) => ({
      report: { ...report, report_id: `r${i}`, card: { ...report.card, name } },
      files: [],
    }))
    await submitReports({ auth: authWith('token'), upstream, reports: many })
    expect(mockOctokit.pulls.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: '[missing_image_language] 4 cards: A, B, C…' }),
    )
  })

  it('refuses an empty batch', async () => {
    await expect(submitReports({ auth: authWith('token'), upstream, reports: [] })).rejects.toBeInstanceOf(
      GitHubClientError,
    )
  })

  it('builds a combined body listing every report', () => {
    const body = buildBatchPrBody([report, { ...report, report_id: 'report-2' }])
    expect(body).toContain('bundles **2 reports**')
    expect(body).toContain('report-1')
    expect(body).toContain('report-2')
  })

  it('falls back to a one-line-per-report body when the full one would exceed GitHub\'s limit', () => {
    const long = { ...report, description: 'x'.repeat(9000) }
    const body = buildBatchPrBody(Array.from({ length: 10 }, (_, i) => ({ ...long, report_id: `report-${i}` })))
    expect(body.length).toBeLessThan(65536)
    expect(body).toContain('bundles **10 reports**')
    expect(body).toContain('`reports/afc/183/report-9.json`')
    expect(body).not.toContain('xxxxxxxxxx')
  })
})

describe('confirmOpenReport', () => {
  const upstream = { owner: 'org', repo: 'scryfix-reports' }

  beforeEach(() => vi.clearAllMocks())

  it('adds a thumbs-up and a comment', async () => {
    await confirmOpenReport(authWith('token'), upstream, 5, ' still broken ')
    expect(mockOctokit.reactions.createForIssue).toHaveBeenCalledWith(
      expect.objectContaining({ issue_number: 5, content: '+1' }),
    )
    expect(mockOctokit.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({ issue_number: 5, body: 'still broken' }),
    )
  })

  it('skips the comment when empty', async () => {
    await confirmOpenReport(authWith('token'), upstream, 5, '  ')
    expect(mockOctokit.issues.createComment).not.toHaveBeenCalled()
  })

  it('requires sign-in', async () => {
    await expect(confirmOpenReport(authWith(null), upstream, 5, '')).rejects.toBeInstanceOf(GitHubClientError)
  })
})
