// Duplicate/related-report detection (doc/project-plan.md §4.3): shows the full current state of
// "known issues" on a card — merged reports (repo contents) and open PRs — before a new one is filed.
// Unauthenticated reads, so they must stay cheap: the anonymous api.github.com quota is 60 requests
// an hour per IP, shared with the stats dashboard. Open PRs are therefore read from the same daily
// index the dashboard uses (githubRead.ts), not searched for.

import { Octokit } from '@octokit/rest'
import type { GitHubTarget } from './github'
import {
  findReportJsonPaths,
  getOpenReportsIndex,
  listOpenPullRequests,
  rawFileUrl,
  type OpenPullRequest,
} from './githubRead'

const octokit = new Octokit()

export interface RelatedReport {
  status: 'merged' | 'open'
  title: string
  url: string
  errorType: string | null
  prNumber: number | null
}

interface ContentEntry {
  name: string
  type: string
  html_url: string
}

async function listDirectory(upstream: GitHubTarget, path: string): Promise<ContentEntry[]> {
  try {
    const { data } = await octokit.repos.getContent({ owner: upstream.owner, repo: upstream.repo, path })
    return Array.isArray(data) ? (data as ContentEntry[]) : []
  } catch (err) {
    if ((err as { status?: number }).status === 404) return []
    throw err
  }
}

async function errorTypeOf(upstream: GitHubTarget, path: string): Promise<string | null> {
  try {
    const response = await fetch(rawFileUrl(upstream.owner, upstream.repo, 'main', path))
    if (!response.ok) return null
    const json = (await response.json()) as { error_type?: string }
    return json.error_type ?? null
  } catch {
    return null
  }
}

export async function findMergedReports(
  upstream: GitHubTarget,
  set: string,
  collectorNumber: string,
): Promise<RelatedReport[]> {
  const folder = `reports/${set}/${collectorNumber}`
  const entries = await listDirectory(upstream, folder)
  const reports = entries.filter((entry) => entry.type === 'file' && entry.name.endsWith('.json'))
  return Promise.all(
    reports.map(async (entry) => ({
      status: 'merged' as const,
      title: entry.name,
      url: entry.html_url,
      errorType: await errorTypeOf(upstream, `${folder}/${entry.name}`),
      prNumber: null,
    })),
  )
}

// Merged reports of the `unlisted_printing` wizard live under reports/_unlisted/{set}/{key}/ — list
// every key folder of the set so a new unlisted report can be cross-checked against them (§5.3).
export async function findMergedUnlistedReports(upstream: GitHubTarget, set: string): Promise<RelatedReport[]> {
  const folders = (await listDirectory(upstream, `reports/_unlisted/${set}`)).filter((e) => e.type === 'dir')
  return folders.map((folder) => ({
    status: 'merged' as const,
    title: `_unlisted/${set}/${folder.name}`,
    url: folder.html_url,
    errorType: 'unlisted_printing',
    prNumber: null,
  }))
}

// Every open PR whose report sits under `folderPrefix`. The report path comes from the snapshot
// index for PRs it already knows (no API request), and from the PR's changed files for the ones
// opened since — the same split as the stats dashboard, for the same reason. This replaced a
// Search API query on the PR text, which cost up to 11 requests per lookup and could not find
// `_unlisted` reports at all (their title names the sibling printing, not the missing set).
export async function findOpenReports(upstream: GitHubTarget, folderPrefix: string): Promise<RelatedReport[]> {
  const index = await getOpenReportsIndex(upstream)
  let prs: OpenPullRequest[]
  try {
    prs = await listOpenPullRequests(upstream)
  } catch (err) {
    // Rate-limited or offline: yesterday's list is better than no check at all.
    if (!index) throw err
    prs = index.pullRequests
  }

  const matches = await Promise.all(
    prs.map(async (pr): Promise<RelatedReport | null> => {
      const known = index?.pullRequests.find(
        (entry) => entry.number === pr.number && entry.headOwner === pr.headOwner && entry.headBranch === pr.headBranch,
      )
      // Every report of the PR counts: a multi-card report touches one folder per card.
      let reportPaths: string[]
      if (known) {
        reportPaths = known.reportPaths
      } else {
        try {
          reportPaths = await findReportJsonPaths(upstream, pr.number)
        } catch {
          // One PR that can't be inspected must not hide the others.
          reportPaths = []
        }
      }
      if (!reportPaths.some((path) => path.startsWith(folderPrefix))) return null
      return {
        status: 'open',
        title: pr.title,
        url: pr.htmlUrl,
        errorType: /^\[([^\]]+)\]/.exec(pr.title)?.[1] ?? null,
        prNumber: pr.number,
      }
    }),
  )
  return matches.filter((match): match is RelatedReport => match !== null)
}

// Merged and open reports are looked up independently: if one source fails (typically the
// anonymous rate limit), what the other found is still shown. Only both failing is an error.
async function combine(
  open: Promise<RelatedReport[]>,
  merged: Promise<RelatedReport[]>,
): Promise<RelatedReport[]> {
  const [openResult, mergedResult] = await Promise.allSettled([open, merged])
  if (openResult.status === 'rejected' && mergedResult.status === 'rejected') throw openResult.reason
  return [
    ...(openResult.status === 'fulfilled' ? openResult.value : []),
    ...(mergedResult.status === 'fulfilled' ? mergedResult.value : []),
  ]
}

export function findRelatedReports(
  upstream: GitHubTarget,
  set: string,
  collectorNumber: string,
): Promise<RelatedReport[]> {
  return combine(
    findOpenReports(upstream, `reports/${set}/${collectorNumber}/`),
    findMergedReports(upstream, set, collectorNumber),
  )
}

export function findRelatedUnlistedReports(upstream: GitHubTarget, set: string): Promise<RelatedReport[]> {
  return combine(
    findOpenReports(upstream, `reports/_unlisted/${set}/`),
    findMergedUnlistedReports(upstream, set),
  )
}
