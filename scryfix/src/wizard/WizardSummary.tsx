import { useMemo, useState } from 'react'
import GitHubConnect from '../components/GitHubConnect'
import { SCRYFALL_LANGUAGES } from '../data/scryfallLanguages'
import { getGitHubAuth } from '../lib/githubAuth'
import {
  checkSubmissionDelay,
  checkWizardDuration,
  lastRecordedSubmission,
  latestDate,
  recordSubmission,
  submissionTooSoonMessage,
  wizardTooFastMessage,
} from '../lib/antiSpam'
import { UPSTREAM_REPO, describeGitHubError, getLastReportDate, submitReports } from '../lib/github'
import type { ScryfallCard } from '../lib/scryfall'
import { buildReport } from '../report/buildReport'
import { downloadReportZip } from '../report/downloadReportZip'
import type { Report } from '../report/types'
import { validateReport } from '../report/validateReport'
import ImageLightbox from './ImageLightbox'
import type { Attachment, WizardAnswers, WizardConfig } from './types'

export interface BatchEntry {
  report: Report
  files: { path: string; file: File }[]
}

// Answers carried over to the next card of a multi-card report (one shared description/links).
export interface SharedAnswers {
  description: string
  external_refs: string[]
}

interface WizardSummaryProps {
  config: WizardConfig
  card: ScryfallCard
  answers: WizardAnswers
  skipped: Record<string, boolean>
  onExit: () => void
  // Anti-spam (doc/project-plan.md §4.2): when the wizard was opened (ms epoch) — it must have been
  // open for a minimum time. Required on purpose: a default would silently switch the gate off for
  // any caller that forgot it.
  startedAt: number
  // Reports already queued for the same PR (multi-card report), submitted together with this one.
  batch?: BatchEntry[]
  onAddCard?: (entry: BatchEntry, shared: SharedAnswers) => void
}

function formatValue(step: WizardConfig['steps'][number], value: WizardAnswers[string] | undefined) {
  if (step.kind === 'select') {
    if (step.options) return typeof value === 'string' && value ? value : '—'
    const lang = SCRYFALL_LANGUAGES.find((l) => l.code === value)
    return lang ? `${lang.name} (${lang.code})` : '—'
  }
  if (step.kind === 'textarea' || step.kind === 'text' || step.kind === 'setCode') {
    return typeof value === 'string' && value.trim() ? value : '—'
  }
  const urls = (value as string[] | undefined) ?? []
  return urls.length > 0 ? urls.join(', ') : '—'
}

function WizardSummary({ config, card, answers, skipped, onExit, startedAt, batch = [], onAddCard }: WizardSummaryProps) {
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [githubUsername, setGithubUsername] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitErrorDetail, setSubmitErrorDetail] = useState<string | null>(null)
  const [prUrl, setPrUrl] = useState<string | null>(null)

  const [reportId] = useState(() => crypto.randomUUID())
  const [createdAt] = useState(() => new Date().toISOString())
  const { report, files } = useMemo(
    () => buildReport({ reportId, createdAt, card, wizard: config, answers, skipped }),
    [reportId, createdAt, card, config, answers, skipped],
  )
  // Read off the report itself, so this screen can never disagree with what gets submitted.
  const missingSteps = config.steps.filter((step) => report.missing.includes(step.id))
  const isIncomplete = report.incomplete

  async function handleDownload() {
    setDownloadError(null)
    try {
      await downloadReportZip(report, files)
    } catch {
      setDownloadError('Could not build the download. Please try again.')
    }
  }

  async function handleSubmit() {
    setSubmitting(true)
    setSubmitError(null)
    setSubmitErrorDetail(null)
    const tooFast = checkWizardDuration(startedAt)
    if (!tooFast.ok) {
      setSubmitError(wizardTooFastMessage(tooFast.remainingMs))
      setSubmitting(false)
      return
    }
    if (githubUsername) {
      // Two sources, the later one wins: what this browser remembers submitting, and what GitHub
      // lists. If the GitHub lookup fails the local record still applies — and if there is none
      // either, the submission goes through: this is a soft, client-side gate, not worth blocking
      // a legitimate report over a failed request.
      let lastOnGitHub: string | null = null
      try {
        lastOnGitHub = await getLastReportDate(getGitHubAuth(), UPSTREAM_REPO, githubUsername)
      } catch {
        // Fall through with the local record only.
      }
      const tooSoon = checkSubmissionDelay(latestDate(lastOnGitHub, lastRecordedSubmission(githubUsername)))
      if (!tooSoon.ok) {
        setSubmitError(submissionTooSoonMessage(tooSoon.remainingMs))
        setSubmitting(false)
        return
      }
    }
    const entries: BatchEntry[] = [...batch, { report, files }].map((entry) => ({
      ...entry,
      report: { ...entry.report, reporter: { github_username: githubUsername } },
    }))
    // Inside the try: a validator that cannot even run must end in an error message, not in a
    // "Submitting…" that never comes back.
    try {
      for (const entry of entries) {
        const validation = await validateReport(entry.report)
        if (!validation.valid) {
          setSubmitError('This report failed schema validation — that is a bug, not something you can fix here.')
          setSubmitErrorDetail(validation.errors.join('\n'))
          return
        }
      }
      const result = await submitReports({
        auth: getGitHubAuth(),
        upstream: UPSTREAM_REPO,
        reports: entries,
      })
      if (githubUsername) recordSubmission(githubUsername)
      setPrUrl(result.prUrl)
    } catch (err) {
      const info = describeGitHubError(err)
      setSubmitError(info.message)
      setSubmitErrorDetail(info.detail)
    } finally {
      setSubmitting(false)
    }
  }

  function handleAddCard() {
    onAddCard?.(
      { report, files },
      {
        description: report.description,
        external_refs: (answers.external_refs as string[] | undefined) ?? [],
      },
    )
  }

  return (
    <div className="wizard wizard-summary">
      <p className="wizard-card-context">
        Reporting on <strong>{card.name}</strong> — {card.set_name} ({card.set.toUpperCase()}) #
        {card.collector_number} · {card.lang}
      </p>
      <h2>Review: {config.title}</h2>

      {batch.length > 0 && (
        <p className="github-connect-hint">
          Multi-card report: {batch.length} other card{batch.length > 1 ? 's' : ''} queued (
          {batch.map((entry) => entry.report.card.name).join(', ')}) — all submitted together in one pull
          request.
        </p>
      )}

      {isIncomplete && (
        <p className="wizard-incomplete-banner">
          Incomplete report — missing {missingSteps.map((step) => step.label.toLowerCase()).join(', ')}.
          It can still be submitted; the community will be able to complete it later.
        </p>
      )}

      <p>
        Report <code>{report.report_id}</code> — submit it as a GitHub pull request, or download it
        as a zip (report.json + any uploaded images) to file it yourself:
      </p>
      <dl>
        {config.steps.map((step) => {
          const value = answers[step.id]
          const attachments = step.kind === 'attachments' ? ((value as Attachment[] | undefined) ?? []) : null

          return (
            <div key={step.id} className="wizard-summary-row">
              <dt>{step.label}</dt>
              <dd>
                {attachments ? (
                  attachments.length > 0 ? (
                    <div className="wizard-summary-thumbs">
                      {attachments.map((attachment) => {
                        // A pasted link is shown as a link, never as an <img>: it can point at any
                        // host (or at a non-image page), and the production CSP's img-src only
                        // allows Scryfall and raw.githubusercontent.com — it would render broken.
                        if (attachment.value.kind === 'url') {
                          return (
                            <a
                              key={attachment.id}
                              className="wizard-summary-link"
                              href={attachment.value.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {attachment.value.url}
                            </a>
                          )
                        }
                        const { previewUrl, file } = attachment.value
                        return (
                          <button
                            key={attachment.id}
                            type="button"
                            className="wizard-summary-thumb"
                            title={file.name}
                            onClick={() => setLightboxUrl(previewUrl)}
                          >
                            <img src={previewUrl} alt={file.name} />
                          </button>
                        )
                      })}
                    </div>
                  ) : report.missing.includes(step.id) ? (
                    <span className="wizard-incomplete-tag">Not provided — marked incomplete</span>
                  ) : (
                    '—'
                  )
                ) : (
                  formatValue(step, value)
                )}
              </dd>
            </div>
          )
        })}
      </dl>

      <details className="wizard-summary-json">
        <summary>View report.json</summary>
        <pre>{JSON.stringify(report, null, 2)}</pre>
      </details>

      {downloadError && <p className="wizard-error">{downloadError}</p>}

      {prUrl ? (
        <p className="wizard-pr-success">
          Submitted! <a href={prUrl} target="_blank" rel="noreferrer">View the pull request</a>.
        </p>
      ) : githubUsername ? (
        <p className="github-connect-hint">
          Connected as {githubUsername}.{' '}
          <button
            type="button"
            className="wizard-link-button"
            disabled={submitting}
            onClick={() => {
              getGitHubAuth().setToken(null)
              setGithubUsername(null)
            }}
          >
            Disconnect
          </button>
        </p>
      ) : (
        <GitHubConnect onConnected={setGithubUsername} />
      )}

      {submitError && (
        <div className="wizard-error">
          <p>{submitError}</p>
          {/* A "please wait" from the anti-spam gates has no technical detail to show. */}
          {submitErrorDetail && (
            <details className="wizard-summary-json">
              <summary>Error details</summary>
              <pre>{submitErrorDetail}</pre>
            </details>
          )}
        </div>
      )}

      <div className="wizard-nav">
        <button type="button" onClick={onExit}>
          Start a new report
        </button>
        {onAddCard && !prUrl && (
          <button type="button" disabled={submitting} onClick={handleAddCard}>
            Add another card to this report
          </button>
        )}
        <button type="button" className="wizard-download" onClick={() => void handleDownload()}>
          Download report (.zip)
        </button>
        {githubUsername && !prUrl && (
          <button
            type="button"
            className="wizard-submit"
            disabled={submitting}
            onClick={() => void handleSubmit()}
          >
            {submitting ? 'Submitting…' : 'Submit as GitHub PR'}
          </button>
        )}
      </div>

      {lightboxUrl && <ImageLightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />}
    </div>
  )
}

export default WizardSummary
