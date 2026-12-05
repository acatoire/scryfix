// An in-memory GitHub, just large enough for what the app does: sign in, fork, write one commit
// through the git data API, open a pull request, list pull requests and their files, react and
// comment, and serve files back from raw.githubusercontent.com. It is stateful on purpose — a report
// submitted in a test then shows up in the duplicate check and on the dashboard of that same test.

export const UPSTREAM = { owner: 'acatoire', repo: 'scryfix' }
export const USER = 'e2e-user'
// Any string works: the fake only checks that the app sends back the token it was given.
export const TEST_TOKEN = 'e2e-test-token-not-a-real-one'
const BASE_SHA = 'base-commit-sha'
const BASE_TREE = 'base-tree-sha'

export interface FakeResponse {
  status: number
  body: unknown
}

export interface Commit {
  sha: string
  message: string
  parents: string[]
  // path → file content, base64 as the app sent it.
  files: Record<string, string>
}

export interface PullRequest {
  number: number
  title: string
  body: string
  base: string
  headOwner: string
  headBranch: string
  author: string
  createdAt: string
  // Report PRs seeded by a test have no commit behind them — their files are listed here instead.
  files: string[]
}

export interface WriteCall {
  method: string
  path: string
}

const ok = (body: unknown, status = 200): FakeResponse => ({ status, body })
const error = (status: number, message: string): FakeResponse => ({
  status,
  body: { message, documentation_url: 'https://docs.github.com/rest' },
})

export class FakeGitHub {
  private counter = 0
  private blobs = new Map<string, string>()
  private trees = new Map<string, Record<string, string>>()
  readonly commits = new Map<string, Commit>()
  // "owner/branch" → commit sha
  readonly branches = new Map<string, string>()
  readonly pullRequests: PullRequest[] = []
  readonly reactions: { issue: number; content: string }[] = []
  readonly comments: { issue: number; body: string }[] = []
  // Every state-changing request the app made, in order — what a test asserts "nothing was sent" on.
  readonly writes: WriteCall[] = []
  // Files already merged on the upstream default branch, and the daily snapshot files.
  readonly upstreamFiles = new Map<string, string>()
  readonly statsFiles = new Map<string, unknown>()
  forked = false

  private next(prefix: string): string {
    return `${prefix}-${++this.counter}`
  }

  // Seeds an open report PR as if someone else had opened it earlier.
  seedPullRequest(pr: Partial<PullRequest> & { files: string[]; title: string }): PullRequest {
    const full: PullRequest = {
      number: 100 + this.pullRequests.length,
      body: '',
      base: 'main',
      headOwner: 'someone-else',
      headBranch: `seeded-${this.pullRequests.length}`,
      author: 'someone-else',
      createdAt: '2026-01-01T00:00:00Z',
      ...pr,
    }
    this.pullRequests.push(full)
    return full
  }

  filesOfBranch(owner: string, branch: string): Record<string, string> {
    const sha = this.branches.get(`${owner}/${branch}`)
    return (sha && this.commits.get(sha)?.files) || {}
  }

  private filesOfPullRequest(pr: PullRequest): string[] {
    const committed = Object.keys(this.filesOfBranch(pr.headOwner, pr.headBranch))
    return committed.length > 0 ? committed : pr.files
  }

  private pullRequestJson(pr: PullRequest) {
    return {
      number: pr.number,
      title: pr.title,
      body: pr.body,
      state: 'open',
      html_url: `https://github.com/${UPSTREAM.owner}/${UPSTREAM.repo}/pull/${pr.number}`,
      created_at: pr.createdAt,
      user: { login: pr.author },
      head: {
        ref: pr.headBranch,
        label: `${pr.headOwner}:${pr.headBranch}`,
        repo: { name: UPSTREAM.repo, owner: { login: pr.headOwner } },
      },
      base: { ref: pr.base },
    }
  }

  // api.github.com
  api(method: string, url: URL, authorization: string | undefined, body: unknown): FakeResponse {
    const path = decodeURIComponent(url.pathname)
    const signedIn = authorization === `token ${TEST_TOKEN}` || authorization === `Bearer ${TEST_TOKEN}`
    if (authorization && !signedIn) return error(401, 'Bad credentials')
    if (method !== 'GET') {
      if (!signedIn) return error(401, 'Requires authentication')
      this.writes.push({ method, path })
    }
    const data = (body ?? {}) as Record<string, unknown>
    const up = `/repos/${UPSTREAM.owner}/${UPSTREAM.repo}`
    const fork = `/repos/${USER}/${UPSTREAM.repo}`

    if (method === 'GET' && path === '/user') {
      return signedIn ? ok({ login: USER }) : error(401, 'Requires authentication')
    }

    if (method === 'POST' && path === `${up}/forks`) {
      this.forked = true
      return ok({ name: UPSTREAM.repo, owner: { login: USER } }, 202)
    }
    if (method === 'GET' && path === fork) {
      return this.forked ? ok({ name: UPSTREAM.repo, default_branch: 'main' }) : error(404, 'Not Found')
    }
    if (method === 'GET' && path === `${fork}/git/ref/heads/main`) {
      return ok({ ref: 'refs/heads/main', object: { sha: BASE_SHA } })
    }
    if (method === 'GET' && path === `${fork}/git/commits/${BASE_SHA}`) {
      return ok({ sha: BASE_SHA, tree: { sha: BASE_TREE } })
    }
    if (method === 'POST' && path === `${fork}/git/blobs`) {
      const sha = this.next('blob')
      this.blobs.set(sha, String(data.content))
      return ok({ sha }, 201)
    }
    if (method === 'POST' && path === `${fork}/git/trees`) {
      if (data.base_tree !== BASE_TREE) return error(422, 'Unknown base tree')
      const files: Record<string, string> = {}
      for (const entry of data.tree as { path: string; sha: string }[]) {
        const content = this.blobs.get(entry.sha)
        if (content === undefined) return error(422, `Unknown blob ${entry.sha}`)
        files[entry.path] = content
      }
      const sha = this.next('tree')
      this.trees.set(sha, files)
      return ok({ sha }, 201)
    }
    if (method === 'POST' && path === `${fork}/git/commits`) {
      const files = this.trees.get(String(data.tree))
      if (!files) return error(422, 'Unknown tree')
      const sha = this.next('commit')
      this.commits.set(sha, { sha, message: String(data.message), parents: data.parents as string[], files })
      return ok({ sha }, 201)
    }
    if (method === 'POST' && path === `${fork}/git/refs`) {
      const branch = String(data.ref).replace('refs/heads/', '')
      if (!this.commits.has(String(data.sha))) return error(422, 'Object does not exist')
      if (this.branches.has(`${USER}/${branch}`)) return error(422, 'Reference already exists')
      this.branches.set(`${USER}/${branch}`, String(data.sha))
      return ok({ ref: data.ref }, 201)
    }

    if (method === 'POST' && path === `${up}/pulls`) {
      const [headOwner, headBranch] = String(data.head).split(':')
      if (!this.branches.has(`${headOwner}/${headBranch}`)) return error(422, 'Validation Failed: head is invalid')
      const pr: PullRequest = {
        number: 100 + this.pullRequests.length,
        title: String(data.title),
        body: String(data.body ?? ''),
        base: String(data.base),
        headOwner,
        headBranch,
        author: USER,
        createdAt: new Date().toISOString(),
        files: [],
      }
      this.pullRequests.push(pr)
      return ok(this.pullRequestJson(pr), 201)
    }
    if (method === 'GET' && path === `${up}/pulls`) {
      // Newest first, like `sort=created&direction=desc`; every fake PR is open.
      const all = [...this.pullRequests].reverse().map((pr) => this.pullRequestJson(pr))
      return ok(url.searchParams.get('page') && url.searchParams.get('page') !== '1' ? [] : all)
    }
    const filesMatch = new RegExp(`^${up}/pulls/(\\d+)/files$`).exec(path)
    if (method === 'GET' && filesMatch) {
      const pr = this.pullRequests.find((p) => p.number === Number(filesMatch[1]))
      if (!pr) return error(404, 'Not Found')
      return ok(this.filesOfPullRequest(pr).map((filename) => ({ filename, status: 'added' })))
    }

    const contents = new RegExp(`^${up}/contents/(.+)$`).exec(path)
    if (method === 'GET' && contents) {
      const folder = `${contents[1].replace(/\/$/, '')}/`
      const entries = new Map<string, 'file' | 'dir'>()
      for (const file of this.upstreamFiles.keys()) {
        if (!file.startsWith(folder)) continue
        const [name, ...rest] = file.slice(folder.length).split('/')
        entries.set(name, rest.length > 0 ? 'dir' : 'file')
      }
      if (entries.size === 0) return error(404, 'Not Found')
      return ok(
        [...entries].map(([name, type]) => ({
          name,
          type,
          path: `${folder}${name}`,
          html_url: `https://github.com/${UPSTREAM.owner}/${UPSTREAM.repo}/blob/main/${folder}${name}`,
        })),
      )
    }

    const reaction = new RegExp(`^${up}/issues/(\\d+)/reactions$`).exec(path)
    if (method === 'POST' && reaction) {
      this.reactions.push({ issue: Number(reaction[1]), content: String(data.content) })
      return ok({ id: 1, content: data.content }, 201)
    }
    const comment = new RegExp(`^${up}/issues/(\\d+)/comments$`).exec(path)
    if (method === 'POST' && comment) {
      this.comments.push({ issue: Number(comment[1]), body: String(data.body) })
      return ok({ id: 1, body: data.body }, 201)
    }

    return error(404, `fakeGitHub has no route for ${method} ${path}`)
  }

  // raw.githubusercontent.com/{owner}/{repo}/{ref}/{path} — a string body is base64 file content.
  raw(url: URL): { status: number; json?: unknown; base64?: string } {
    const [, owner, , ref, ...rest] = decodeURIComponent(url.pathname).split('/')
    const path = rest.join('/')
    if (owner === UPSTREAM.owner && ref === 'stats') {
      return this.statsFiles.has(path) ? { status: 200, json: this.statsFiles.get(path) } : { status: 404 }
    }
    const content =
      owner === UPSTREAM.owner && ref === 'main' ? this.upstreamFiles.get(path) : this.filesOfBranch(owner, ref)[path]
    return content === undefined ? { status: 404 } : { status: 200, base64: content }
  }
}
