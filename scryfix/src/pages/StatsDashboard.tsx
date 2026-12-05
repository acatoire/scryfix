import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import TimeSeriesChart from '../components/TimeSeriesChart'
import { UPSTREAM_REPO } from '../lib/github'
import {
  findReportJsonPaths,
  getOpenReportsIndex,
  getRawJson,
  getStatsHistory,
  isRateLimitError,
  listOpenPullRequests,
  type IndexedPullRequest,
  type OpenPullRequest,
  type OpenReportsIndex,
  type StatsSnapshot,
} from '../lib/githubRead'
import type { Report } from '../report/types'
import { validateReport } from '../report/validateReport'
import './StatsDashboard.css'

// `report: null` means the PR does carry a report.json but it couldn't be loaded or doesn't match
// the schema — shown as "unreadable" rather than silently passed off as ready for review.
interface PullRequestRow {
  pr: OpenPullRequest
  reportPath: string | null
  report: Report | null
  // A multi-card report: the row shows its first card, and how many more the PR carries.
  otherReports: number
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`
}

// What the snapshot index already knows about a PR. Matched on the head too, not just the number,
// so an entry can never be applied to a different branch than the one it was computed for.
function indexedEntry(index: OpenReportsIndex | null, pr: OpenPullRequest): IndexedPullRequest | undefined {
  return index?.pullRequests.find(
    (entry) =>
      entry.number === pr.number &&
      entry.headOwner === pr.headOwner &&
      entry.headRepo === pr.headRepo &&
      entry.headBranch === pr.headBranch,
  )
}

// Resolves to null for a PR that isn't a report at all (a code/doc PR on the app itself, which
// lives in the same repo) — those don't belong in this table.
async function loadRow(pr: OpenPullRequest, index: OpenReportsIndex | null): Promise<PullRequestRow | null> {
  let reportPaths: string[]
  const known = indexedEntry(index, pr)
  if (known) {
    reportPaths = known.reportPaths
  } else {
    // Only PRs opened since the last snapshot get here — one API request each.
    try {
      reportPaths = await findReportJsonPaths(UPSTREAM_REPO, pr.number)
    } catch {
      return { pr, reportPath: null, report: null, otherReports: 0 }
    }
  }
  if (reportPaths.length === 0) return null
  const reportPath = reportPaths[0]
  const otherReports = reportPaths.length - 1
  try {
    // The file comes straight off a contributor's branch — anyone can open a PR with arbitrary
    // JSON in it, so it must pass the schema before any of its fields are rendered.
    const report = await getRawJson<Report>(pr.headOwner, pr.headRepo, pr.headBranch, reportPath)
    const { valid } = await validateReport(report)
    return { pr, reportPath, report: valid ? report : null, otherReports }
  } catch {
    return { pr, reportPath, report: null, otherReports }
  }
}

interface LoadedRows {
  rows: PullRequestRow[]
  // Set when the live list couldn't be had and the rows come from the snapshot index instead.
  staleSince: string | null
}

async function loadRows(): Promise<LoadedRows> {
  const index = await getOpenReportsIndex(UPSTREAM_REPO)
  let prs: OpenPullRequest[]
  let staleSince: string | null = null
  try {
    prs = await listOpenPullRequests(UPSTREAM_REPO)
  } catch (err) {
    if (!index) throw err
    prs = index.pullRequests
    staleSince = index.generatedAt
  }
  const loaded = await Promise.all(prs.map((pr) => loadRow(pr, index)))
  return { rows: loaded.filter((row) => row !== null), staleSince }
}

function formatSnapshotDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function linkQuery(pr: OpenPullRequest, reportPath: string): string {
  return new URLSearchParams({
    owner: pr.headOwner,
    repo: pr.headRepo,
    branch: pr.headBranch,
    path: reportPath,
  }).toString()
}

function StatsDashboard() {
  const [rows, setRows] = useState<PullRequestRow[] | null>(null)
  const [history, setHistory] = useState<StatsSnapshot[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [staleSince, setStaleSince] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    loadRows()
      .then((loaded) => {
        if (cancelled) return
        setRows(loaded.rows)
        setStaleSince(loaded.staleSince)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(
          isRateLimitError(err)
            ? "GitHub's hourly limit for anonymous requests has been reached from your network — try again in a little while."
            : 'Could not load open pull requests from GitHub.',
        )
      })

    getStatsHistory(UPSTREAM_REPO).then((data) => {
      if (!cancelled) setHistory(data)
    })

    return () => {
      cancelled = true
    }
  }, [])

  return (
    <section id="center" className="stats-dashboard">
      <h1>Stats dashboard</h1>
      <p>
        Read-only view of <code>{UPSTREAM_REPO.owner}/{UPSTREAM_REPO.repo}</code> — open reports awaiting
        review, and growth over time.
      </p>

      {error && <p className="wizard-error">{error}</p>}

      <h2>Open reports</h2>
      {staleSince && (
        <p className="stats-stale-notice">
          GitHub isn't answering live requests right now — showing the list as of {formatSnapshotDate(staleSince)}.
          Reports opened since then are missing.
        </p>
      )}
      {error ? null : rows === null ? (
        <p>Loading open pull requests…</p>
      ) : rows.length === 0 ? (
        <p>No open reports right now.</p>
      ) : (
        <table className="stats-pr-table">
          <thead>
            <tr>
              <th scope="col">Status</th>
              <th scope="col">Card</th>
              <th scope="col">Links</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ pr, reportPath, report, otherReports }) => {
              const folderPath = reportPath?.split('/').slice(0, -1).join('/')
              return (
                <tr key={pr.number}>
                  <td>
                    {!report ? (
                      <span
                        title="Could not read this report — it failed to load or does not match the report schema"
                        aria-label="Unreadable report"
                        className="stats-pr-status-unreadable"
                      >
                        ❓
                      </span>
                    ) : report.incomplete ? (
                      <span
                        title="Needs completion — the report is missing required data"
                        aria-label="Needs completion"
                        className="stats-pr-status-incomplete"
                      >
                        ⚠️
                      </span>
                    ) : (
                      <span title="Ready for review" aria-label="Ready for review" className="stats-pr-status-ready">
                        ✅
                      </span>
                    )}
                  </td>
                  <td>
                    {report ? `${report.card.name} (${report.card.set.toUpperCase()} #${report.card.collector_number})` : pr.title}
                    {otherReports > 0 && (
                      <span title="This pull request bundles several cards — open it on GitHub to see them all">
                        {' '}
                        + {otherReports} more card{otherReports > 1 ? 's' : ''}
                      </span>
                    )}
                  </td>
                  <td className="stats-pr-links">
                    <a href={pr.htmlUrl} target="_blank" rel="noreferrer" title="Review on GitHub" aria-label="Review on GitHub">
                      🔀
                    </a>
                    {reportPath && (
                      <Link
                        to={`/report?${linkQuery(pr, reportPath)}`}
                        title="View in app"
                        aria-label="View in app"
                      >
                        👁
                      </Link>
                    )}
                    {folderPath && (
                      <a
                        href={`https://github.com/${pr.headOwner}/${pr.headRepo}/tree/${pr.headBranch}/${folderPath}`}
                        target="_blank"
                        rel="noreferrer"
                        title="Report folder"
                        aria-label="Report folder"
                      >
                        📁
                      </a>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <h2>History</h2>
      <div className="stats-charts">
        <TimeSeriesChart label="Open PRs" points={(history ?? []).map((h) => ({ date: h.date, value: h.open_prs }))} />
        <TimeSeriesChart
          label="Images in repo"
          points={(history ?? []).map((h) => ({ date: h.date, value: h.image_count }))}
        />
        <TimeSeriesChart
          label="Repo size (.git)"
          points={(history ?? []).map((h) => ({ date: h.date, value: h.repo_size_bytes }))}
          formatValue={formatBytes}
        />
      </div>
    </section>
  )
}

export default StatsDashboard
