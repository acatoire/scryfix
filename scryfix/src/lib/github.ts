// GitHub write client: fork/branch/commit/PR automation onto the reports repo (doc/project-plan.md
// §4.5). Pure api.github.com REST calls (git data API, git/refs, pulls) — no CORS relay needed here,
// unlike the OAuth token exchange in §4.1, so this works unchanged against the PAT auth stand-in
// (githubAuth.ts) today and against Device Flow later.

import { Octokit } from '@octokit/rest'
import type { Report, ReportAttachmentItem } from '../report/types'
import type { GitHubAuth } from './githubAuth'

export interface GitHubTarget {
  owner: string
  repo: string
}

// Reports live in a /reports folder inside the app's own repo, not a separate data repo — see
// ai/decisions.md.
export const UPSTREAM_REPO: GitHubTarget = { owner: 'acatoire', repo: 'scryfix' }

export class GitHubClientError extends Error {}

function octokitFor(auth: GitHubAuth): Octokit {
  const token = auth.getToken()
  if (!token) throw new GitHubClientError('Not signed in to GitHub.')
  return new Octokit({ auth: token })
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function stringToBase64(text: string): string {
  return uint8ArrayToBase64(new TextEncoder().encode(text))
}

async function fileToBase64(file: File): Promise<string> {
  return uint8ArrayToBase64(new Uint8Array(await file.arrayBuffer()))
}

// A freshly-created fork's refs aren't immediately queryable — GitHub clones it in the background
// after `createFork` returns (202 Accepted, before the clone is done), and answers 404 (or 409,
// "Git Repository is empty") until it's there. An already-forked repo skips this entirely (200 OK,
// ready right away), so most calls never actually retry. Anything else — a 401/403 from a bad or
// under-scoped token, a network failure — is not going to fix itself in five seconds: fail at once.
function isForkNotReadyError(err: unknown): boolean {
  return isOctokitLikeError(err) && (err.status === 404 || err.status === 409)
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 5, delayMs = 1000): Promise<T> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (attempt === attempts || !isForkNotReadyError(err)) throw err
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
  throw new Error('unreachable')
}

async function ensureFork(octokit: Octokit, upstream: GitHubTarget): Promise<GitHubTarget> {
  const { data: fork } = await octokit.repos.createFork({ owner: upstream.owner, repo: upstream.repo })
  return { owner: fork.owner!.login, repo: fork.name }
}

async function getDefaultBranchSha(
  octokit: Octokit,
  target: GitHubTarget,
): Promise<{ branch: string; sha: string }> {
  const { data: repoData } = await octokit.repos.get({ owner: target.owner, repo: target.repo })
  const branch = repoData.default_branch
  const { data: ref } = await withRetry(() =>
    octokit.git.getRef({ owner: target.owner, repo: target.repo, ref: `heads/${branch}` }),
  )
  return { branch, sha: ref.object.sha }
}

// Builds one commit holding every file of the report, without touching any branch yet. Going
// through the git data API (blobs → tree → commit) rather than the Contents API, which makes one
// commit per file: a report with several images used to land as a string of identical-looking
// commits, and a failure midway left a half-filled branch behind.
async function createReportCommit(
  octokit: Octokit,
  fork: GitHubTarget,
  parentSha: string,
  files: { path: string; base64Content: string }[],
  message: string,
): Promise<string> {
  const { data: parent } = await octokit.git.getCommit({
    owner: fork.owner,
    repo: fork.repo,
    commit_sha: parentSha,
  })

  // One at a time, not Promise.all — GitHub's secondary rate limit penalises bursts of concurrent
  // content-creating requests from the same token.
  const tree: { path: string; mode: '100644'; type: 'blob'; sha: string }[] = []
  for (const { path, base64Content } of files) {
    const { data: blob } = await octokit.git.createBlob({
      owner: fork.owner,
      repo: fork.repo,
      content: base64Content,
      encoding: 'base64',
    })
    tree.push({ path, mode: '100644', type: 'blob', sha: blob.sha })
  }

  const { data: newTree } = await octokit.git.createTree({
    owner: fork.owner,
    repo: fork.repo,
    base_tree: parent.tree.sha,
    tree,
  })
  const { data: commit } = await octokit.git.createCommit({
    owner: fork.owner,
    repo: fork.repo,
    message,
    tree: newTree.sha,
    parents: [parentSha],
  })
  return commit.sha
}

// Publishes the finished commit as the report's branch — the only step that makes anything
// visible, so the branch either doesn't exist or holds the complete report.
async function pointBranchAt(
  octokit: Octokit,
  fork: GitHubTarget,
  branch: string,
  commitSha: string,
): Promise<void> {
  try {
    await octokit.git.createRef({
      owner: fork.owner,
      repo: fork.repo,
      ref: `refs/heads/${branch}`,
      sha: commitSha,
    })
  } catch (err) {
    // 422 = the branch already exists: a previous submit attempt of this same report got this far
    // and failed later, e.g. while opening the PR (the branch is named after the report's own
    // random id, so nothing else can own it). Move it onto the new commit so the retry can succeed.
    if (!isOctokitLikeError(err) || err.status !== 422) throw err
    await octokit.git.updateRef({
      owner: fork.owner,
      repo: fork.repo,
      ref: `heads/${branch}`,
      sha: commitSha,
      force: true,
    })
  }
}

async function openPullRequest(
  octokit: Octokit,
  upstream: GitHubTarget,
  fork: GitHubTarget,
  base: string,
  head: string,
  title: string,
  body: string,
): Promise<{ url: string; number: number }> {
  const { data: pr } = await octokit.pulls.create({
    owner: upstream.owner,
    repo: upstream.repo,
    base,
    head: `${fork.owner}:${head}`,
    title,
    body,
  })
  return { url: pr.html_url, number: pr.number }
}

function urlsOf(items: ReportAttachmentItem[]): string[] {
  return items.filter((item): item is { type: 'url'; value: string } => item.type === 'url').map((item) => item.value)
}

// GitHub shows this as the PR's body — without it, a reviewer sees only the branch diff with no
// context on what the report actually claims or which sources back it up.
export function buildPrBody(report: Report): string {
  const lines: string[] = [
    `**${report.card.name}** — ${report.card.set.toUpperCase()} #${report.card.collector_number} (${report.card.lang})`,
    '',
    `Scryfall: ${report.card.scryfall_url}`,
  ]

  if (report.incomplete) {
    lines.push(
      '',
      `⚠️ **Incomplete report** — missing ${report.missing.join(', ')}. The community can complete this later.`,
    )
  }

  lines.push('', '### Description', report.description.trim() || '_No description provided._')

  const evidenceUrls = urlsOf(report.evidence)
  if (evidenceUrls.length > 0) {
    lines.push('', '### Evidence links', ...evidenceUrls.map((url) => `- ${url}`))
  }

  const fixUrls = urlsOf(report.fix_files)
  if (fixUrls.length > 0) {
    lines.push('', '### Fix reference links', ...fixUrls.map((url) => `- ${url}`))
  }

  if (report.external_refs.length > 0) {
    lines.push(
      '',
      '### External references',
      ...report.external_refs.map((ref) => `- [${ref.source}](${ref.url})`),
    )
  }

  lines.push('', `_Report ID: \`${report.report_id}\`_`)
  return lines.join('\n')
}

// Matches the /reports/{set}/{number}/... vs /reports/_unlisted/{set}/{key}/... split in §4.5.
function reportBasePath(report: Report): string {
  if (report.unlisted.is_unlisted) {
    const key = report.unlisted.collector_number_hash ?? 'unknown'
    return `reports/_unlisted/${report.unlisted.set_code}/${key}`
  }
  return `reports/${report.card.set}/${report.card.collector_number}`
}

// Duck-typed rather than `instanceof @octokit/request-error` — avoids importing that package just
// for a type check, and Octokit's own errors match this shape regardless of which call threw.
interface OctokitLikeError {
  status?: number
  message: string
  response?: { status?: number; url?: string; data?: unknown }
}

function isOctokitLikeError(err: unknown): err is OctokitLikeError {
  return typeof err === 'object' && err !== null && 'message' in err && 'status' in err
}

export interface GitHubErrorInfo {
  message: string
  detail: string
}

// Never include `err.request` here — Octokit's request object carries the Authorization header
// with the user's raw PAT, and this text is shown directly in the UI for the user to copy/paste.
export function describeGitHubError(err: unknown): GitHubErrorInfo {
  if (err instanceof GitHubClientError) {
    return { message: err.message, detail: err.message }
  }
  if (isOctokitLikeError(err)) {
    const status = err.status ?? err.response?.status
    const data = err.response?.data as { message?: string; documentation_url?: string } | undefined
    const message = data?.message
      ? `GitHub API error ${status ?? ''}: ${data.message}`.trim()
      : `GitHub API error ${status ?? ''}: ${err.message}`.trim()
    const detail = JSON.stringify(
      { status, url: err.response?.url, message: data?.message, documentation_url: data?.documentation_url },
      null,
      2,
    )
    return { message, detail }
  }
  if (err instanceof Error) {
    return { message: `Could not submit to GitHub: ${err.message}`, detail: err.stack ?? err.message }
  }
  return { message: 'Could not submit to GitHub.', detail: String(err) }
}

// When this account last opened a *report* PR on the upstream repo — feeds the "minimum delay
// between submissions" gate (doc/project-plan.md §4.2). Null when none is found.
// The plain PR list, not the Search API: search is eventually consistent and routinely doesn't
// know yet about a PR opened a minute ago, which is exactly the case the gate exists for. Signed in,
// because the user is by the time they submit — the anonymous quota is shared per IP. Only the 100
// most recent PRs are looked at; that covers any five-minute window by a wide margin.
export async function getLastReportDate(
  auth: GitHubAuth,
  upstream: GitHubTarget,
  username: string,
): Promise<string | null> {
  const { data } = await octokitFor(auth).pulls.list({
    owner: upstream.owner,
    repo: upstream.repo,
    state: 'all',
    sort: 'created',
    direction: 'desc',
    per_page: 100,
  })
  const login = username.toLowerCase()
  // Report PRs are titled `[error_type] …` (see submitReport) — an ordinary code PR by a maintainer
  // must not make them wait to report a card.
  const last = data.find((pr) => pr.user?.login.toLowerCase() === login && pr.title.startsWith('['))
  return last?.created_at ?? null
}

export interface SubmittedReport {
  report: Report
  files: { path: string; file: File }[]
}

export interface SubmitReportInput {
  auth: GitHubAuth
  upstream: GitHubTarget
  report: Report
  files: { path: string; file: File }[]
}

export interface SubmitReportsInput {
  auth: GitHubAuth
  upstream: GitHubTarget
  reports: SubmittedReport[]
}

export interface SubmitReportResult {
  prUrl: string
  prNumber: number
}

function prTitleFor(reports: Report[]): string {
  const first = reports[0]
  if (reports.length === 1) {
    return `[${first.error_type}] ${first.card.name} (${first.card.set.toUpperCase()} #${first.card.collector_number})`
  }
  const names = [...new Set(reports.map((r) => r.card.name))]
  const summary = names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')}…`
  return `[${first.error_type}] ${reports.length} cards: ${summary}`
}

const MAX_PR_BODY_LENGTH = 60000

// Multi-card reports: one PR that touches one report folder per card (decision in ai/decisions.md).
export function buildBatchPrBody(reports: Report[]): string {
  if (reports.length === 1) return buildPrBody(reports[0])
  const intro = `This PR bundles **${reports.length} reports** of the same underlying issue.`
  const full = [intro, ...reports.flatMap((report) => ['', '---', '', buildPrBody(report)])].join('\n')
  if (full.length <= MAX_PR_BODY_LENGTH) return full
  // GitHub rejects a PR body over 65536 characters. Everything is in the report files anyway, so a
  // batch too large to describe in full gets one line per report instead.
  return [
    intro,
    '',
    ...reports.map(
      (report) =>
        `- ${report.card.name} (${report.card.set.toUpperCase()} #${report.card.collector_number}) — \`${reportBasePath(report)}/${report.report_id}.json\``,
    ),
  ].join('\n')
}

export async function submitReports({ auth, upstream, reports }: SubmitReportsInput): Promise<SubmitReportResult> {
  if (reports.length === 0) throw new GitHubClientError('Nothing to submit.')
  const octokit = octokitFor(auth)

  const fork = await ensureFork(octokit, upstream)
  const { branch: baseBranch, sha } = await getDefaultBranchSha(octokit, fork)
  const branch = reports[0].report.report_id

  // Every card of a multi-card report goes into the same single commit: the PR is either whole or
  // not there at all.
  const commitFiles: { path: string; base64Content: string }[] = []
  for (const { report, files } of reports) {
    const basePath = reportBasePath(report)
    commitFiles.push({
      path: `${basePath}/${report.report_id}.json`,
      base64Content: stringToBase64(JSON.stringify(report, null, 2)),
    })
    for (const { path, file } of files) {
      commitFiles.push({ path: `${basePath}/${path}`, base64Content: await fileToBase64(file) })
    }
  }
  const first = reports[0].report
  const message =
    reports.length === 1
      ? `Add report ${first.report_id} for ${first.card.name}`
      : `Add ${reports.length} reports (${first.error_type}), starting with ${first.card.name}`
  const commitSha = await createReportCommit(octokit, fork, sha, commitFiles, message)
  await pointBranchAt(octokit, fork, branch, commitSha)

  const pr = await openPullRequest(
    octokit,
    upstream,
    fork,
    baseBranch,
    branch,
    prTitleFor(reports.map((r) => r.report)),
    buildBatchPrBody(reports.map((r) => r.report)),
  )
  return { prUrl: pr.url, prNumber: pr.number }
}

export function submitReport({ auth, upstream, report, files }: SubmitReportInput): Promise<SubmitReportResult> {
  return submitReports({ auth, upstream, reports: [{ report, files }] })
}

// "+1" on an open report PR (doc/project-plan.md §4.4): a 👍 reaction plus an optional short
// comment — no new file, no new PR.
export async function confirmOpenReport(
  auth: GitHubAuth,
  upstream: GitHubTarget,
  prNumber: number,
  comment: string,
): Promise<void> {
  const octokit = octokitFor(auth)
  await octokit.reactions.createForIssue({
    owner: upstream.owner,
    repo: upstream.repo,
    issue_number: prNumber,
    content: '+1',
  })
  const trimmed = comment.trim()
  if (trimmed) {
    await octokit.issues.createComment({
      owner: upstream.owner,
      repo: upstream.repo,
      issue_number: prNumber,
      body: trimmed,
    })
  }
}
