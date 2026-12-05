// Read-only GitHub data for the stats dashboard (doc/project-plan-deliverables-phase-2.md item 2).
// Unauthenticated api.github.com calls — all data here is public, so the dashboard works for any
// visitor without asking them to paste a PAT (unlike src/lib/github.ts's write path).

import { Octokit } from '@octokit/rest'
import type { GitHubTarget } from './github'

const octokit = new Octokit()

export interface OpenPullRequest {
  number: number
  title: string
  htmlUrl: string
  headOwner: string
  // A fork isn't necessarily named like upstream (GitHub renames it to e.g. `scryfix-1` when the
  // user already owns a repo with that name), so never assume `upstream.repo` here.
  headRepo: string
  headBranch: string
  author: string | null
  createdAt: string
}

export async function listOpenPullRequests(upstream: GitHubTarget): Promise<OpenPullRequest[]> {
  // Every page, not just the first 100 — one request per 100 open PRs.
  const data = await octokit.paginate(octokit.pulls.list, {
    owner: upstream.owner,
    repo: upstream.repo,
    state: 'open',
    per_page: 100,
  })
  return data.map((pr) => ({
    number: pr.number,
    title: pr.title,
    htmlUrl: pr.html_url,
    headOwner: pr.head.repo?.owner.login ?? pr.head.label.split(':')[0],
    headRepo: pr.head.repo?.name ?? upstream.repo,
    headBranch: pr.head.ref,
    author: pr.user?.login ?? null,
    createdAt: pr.created_at,
  }))
}

// The report.json paths aren't guaranteed by PR number alone — read them off the PR's own changed
// files rather than guessing from the title/branch name. Usually one; a multi-card report carries
// one per card, so every page of changed files is read (empty for a PR that isn't a report).
export async function findReportJsonPaths(upstream: GitHubTarget, prNumber: number): Promise<string[]> {
  const files = await octokit.paginate(octokit.pulls.listFiles, {
    owner: upstream.owner,
    repo: upstream.repo,
    pull_number: prNumber,
    per_page: 100,
  })
  return files
    .map((file) => file.filename)
    .filter((filename) => filename.startsWith('reports/') && filename.endsWith('.json'))
}

export function rawFileUrl(owner: string, repo: string, ref: string, path: string): string {
  return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`
}

export async function getRawJson<T>(owner: string, repo: string, ref: string, path: string): Promise<T> {
  const response = await fetch(rawFileUrl(owner, repo, ref, path))
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`)
  return response.json() as Promise<T>
}

export interface StatsSnapshot {
  date: string
  open_prs: number
  image_count: number
  repo_size_bytes: number
}

// The daily snapshot files live on their own branch, so their commits stay out of main's history.
const STATS_BRANCH = 'stats'

// Written by .github/workflows/stats-snapshot.yml — a static site can't compute "history" live, so
// this is the one piece of dashboard data that isn't fetched fresh from the API on every visit.
export async function getStatsHistory(upstream: GitHubTarget): Promise<StatsSnapshot[]> {
  try {
    return await getRawJson<StatsSnapshot[]>(upstream.owner, upstream.repo, STATS_BRANCH, 'history.json')
  } catch {
    return []
  }
}

// One entry per open PR on the repo — report PRs and ordinary code PRs alike. `reportPaths` is
// empty for a PR that carries no report.json, which is what lets the dashboard skip it without
// asking; it has several entries for a multi-card report. `reportPath` is the first of them.
export interface IndexedPullRequest extends OpenPullRequest {
  reportPath: string | null
  reportPaths: string[]
}

export interface OpenReportsIndex {
  generatedAt: string
  pullRequests: IndexedPullRequest[]
}

interface RawIndexEntry {
  number: number
  title: string
  html_url: string
  head_owner: string | null
  head_repo: string | null
  head_branch: string
  author: string | null
  created_at: string
  report_path: string | null
  // Added with multi-card reports; absent from an index written by an older workflow run.
  report_paths?: unknown
}

function reportPathsOf(entry: RawIndexEntry): string[] {
  if (Array.isArray(entry.report_paths)) {
    return entry.report_paths.filter((path): path is string => typeof path === 'string')
  }
  return entry.report_path ? [entry.report_path] : []
}

function isRawIndexEntry(entry: unknown): entry is RawIndexEntry {
  if (typeof entry !== 'object' || entry === null) return false
  const e = entry as Record<string, unknown>
  return (
    typeof e.number === 'number' &&
    typeof e.title === 'string' &&
    typeof e.html_url === 'string' &&
    typeof e.head_branch === 'string' &&
    typeof e.created_at === 'string' &&
    (e.report_path === null || typeof e.report_path === 'string')
  )
}

// Also written by stats-snapshot.yml. The anonymous api.github.com quota is 60 requests an hour per
// IP, and resolving each PR's report path costs one request per PR — this index answers that for
// every PR that was already open at the last snapshot, and stands in for the whole list once the
// quota is gone. Fetched from raw.githubusercontent.com, which that quota doesn't cover.
// Resolves to null when the file is missing or malformed: the dashboard then just works without it.
export async function getOpenReportsIndex(upstream: GitHubTarget): Promise<OpenReportsIndex | null> {
  try {
    const raw = await getRawJson<{ generated_at?: unknown; pull_requests?: unknown }>(
      upstream.owner,
      upstream.repo,
      STATS_BRANCH,
      'open-reports.json',
    )
    if (typeof raw?.generated_at !== 'string' || !Array.isArray(raw.pull_requests)) return null
    return {
      generatedAt: raw.generated_at,
      pullRequests: raw.pull_requests
        // An entry whose fork was deleted has no head owner/repo — nothing to load a report from.
        .filter(isRawIndexEntry)
        .filter((entry) => typeof entry.head_owner === 'string' && typeof entry.head_repo === 'string')
        .map((entry) => ({
          number: entry.number,
          title: entry.title,
          htmlUrl: entry.html_url,
          headOwner: entry.head_owner as string,
          headRepo: entry.head_repo as string,
          headBranch: entry.head_branch,
          author: typeof entry.author === 'string' ? entry.author : null,
          createdAt: entry.created_at,
          reportPath: reportPathsOf(entry)[0] ?? null,
          reportPaths: reportPathsOf(entry),
        })),
    }
  } catch {
    return null
  }
}

// GitHub answers 403 (primary limit) or 429 (secondary) once the quota is used up; a 403 for any
// other reason doesn't mention the rate limit and keeps a non-zero `x-ratelimit-remaining`.
export function isRateLimitError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const { status, message, response } = err as {
    status?: unknown
    message?: unknown
    response?: { headers?: Record<string, unknown> }
  }
  if (status === 429) return true
  if (status !== 403) return false
  return (
    response?.headers?.['x-ratelimit-remaining'] === '0' ||
    (typeof message === 'string' && message.toLowerCase().includes('rate limit'))
  )
}
