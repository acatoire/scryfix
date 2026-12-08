import { useEffect, useState } from 'react'
import { findRelatedReports, type RelatedReport } from '../lib/duplicates'
import { UPSTREAM_REPO, confirmOpenReport, describeGitHubError } from '../lib/github'
import { getGitHubAuth } from '../lib/githubAuth'
import type { ScryfallCard } from '../lib/scryfall'
import { WIZARDS } from '../wizard/wizards'
import '../wizard/choice.css'
import GitHubConnect from './GitHubConnect'
import MythicToolCheck from './MythicToolCheck'

interface DuplicateCheckProps {
  card: ScryfallCard
  onStart: (wizardId: string) => void
  // Set for the later cards of a multi-card report: the wizard is the first card's, not a choice.
  lockedWizardId?: string
  onCancel: () => void
}

type Lookup = { kind: 'loading' } | { kind: 'error' } | { kind: 'done'; reports: RelatedReport[] }

// Runs right after card lookup, before a wizard is chosen (doc/project-plan.md §4.3): shows what is
// already known about the card, lets the user "+1" an open report instead of filing a duplicate
// (§4.4), and offers a Mythic Tools search.
function DuplicateCheck({ card, onStart, onCancel, lockedWizardId }: DuplicateCheckProps) {
  const lockedWizard = WIZARDS.find((wizard) => wizard.id === lockedWizardId)
  const [lookup, setLookup] = useState<Lookup>({ kind: 'loading' })
  const [wizardId, setWizardId] = useState(WIZARDS[0].id)
  const [confirming, setConfirming] = useState<number | null>(null)
  const [signedIn, setSignedIn] = useState(() => Boolean(getGitHubAuth().getToken()))
  const [comment, setComment] = useState('')
  const [confirmed, setConfirmed] = useState<Set<number>>(new Set())
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    let cancelled = false
    findRelatedReports(UPSTREAM_REPO, card.set, card.collector_number)
      .then((reports) => !cancelled && setLookup({ kind: 'done', reports }))
      .catch(() => !cancelled && setLookup({ kind: 'error' }))
    return () => {
      cancelled = true
    }
  }, [card])

  // The comment box and its error belong to one report: opening another one, or closing it, starts clean.
  function openConfirmation(prNumber: number | null) {
    setConfirming(prNumber)
    setComment('')
    setConfirmError(null)
  }

  async function sendConfirmation(prNumber: number) {
    if (sending) return
    setConfirmError(null)
    setSending(true)
    try {
      await confirmOpenReport(getGitHubAuth(), UPSTREAM_REPO, prNumber, comment)
      setConfirmed((prev) => new Set(prev).add(prNumber))
      openConfirmation(null)
    } catch (err) {
      if ((err as { status?: number } | null)?.status === 401) {
        // The stored token was revoked or has expired: forget it, so the connect form comes back
        // instead of every retry failing the same way.
        getGitHubAuth().setToken(null)
        setSignedIn(false)
        setConfirmError('GitHub no longer accepts this token — connect again to send your confirmation.')
      } else {
        setConfirmError(describeGitHubError(err).message)
      }
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="duplicate-check">
      <p className="wizard-card-context">
        Reporting on <strong>{card.name}</strong> — {card.set_name} ({card.set.toUpperCase()}) #
        {card.collector_number} · {card.lang}
      </p>

      <h2>Known reports for this card</h2>
      {lookup.kind === 'loading' && <p>Checking existing reports…</p>}
      {lookup.kind === 'error' && (
        <p className="wizard-error">Could not check existing reports — you can still continue.</p>
      )}
      {lookup.kind === 'done' && lookup.reports.length === 0 && <p>No existing reports for this card.</p>}
      {lookup.kind === 'done' && lookup.reports.length > 0 && (
        <ul className="duplicate-check-list">
          {lookup.reports.map((related) => (
            <li key={related.url}>
              <span className={`duplicate-check-status duplicate-check-${related.status}`}>
                {related.status === 'open' ? 'Open PR' : 'Merged'}
              </span>{' '}
              <a href={related.url} target="_blank" rel="noreferrer">
                {related.title}
              </a>
              {related.errorType && <span> ({related.errorType})</span>}
              {related.prNumber !== null &&
                (confirmed.has(related.prNumber) ? (
                  <span> — thanks for confirming!</span>
                ) : (
                  <button type="button" disabled={sending} onClick={() => openConfirmation(related.prNumber)}>
                    👍 Still present
                  </button>
                ))}
              {related.prNumber !== null && confirming === related.prNumber && (
                <div className="duplicate-check-confirm">
                  {signedIn ? (
                    <>
                      <label className="wizard-field">
                        Add a short comment (optional)
                        <textarea rows={2} value={comment} onChange={(event) => setComment(event.target.value)} />
                      </label>
                      <button type="button" disabled={sending} onClick={() => void sendConfirmation(related.prNumber!)}>
                        {sending ? 'Sending…' : 'Send confirmation'}
                      </button>
                    </>
                  ) : (
                    <GitHubConnect onConnected={() => setSignedIn(true)} purpose="confirm" />
                  )}
                  {confirmError && <p className="wizard-error">{confirmError}</p>}
                  <button type="button" className="wizard-link-button" disabled={sending} onClick={() => openConfirmation(null)}>
                    Cancel
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <MythicToolCheck card={card} />

      {lockedWizard ? (
        <p>
          Same kind of problem as the other cards of this report: <strong>{lockedWizard.title}</strong>.
        </p>
      ) : (
        // Radio cards rather than a <select>: each choice carries its explanation, and they are easier
        // to tap on a phone than a native dropdown.
        <fieldset className="wizard-choice" role="radiogroup" aria-labelledby="wizard-choice-legend">
          <legend id="wizard-choice-legend">What kind of problem is it?</legend>
          <div className="wizard-choice-options">
            {WIZARDS.map((wizard) => (
              <label key={wizard.id} className="wizard-choice-option">
                <input
                  type="radio"
                  name="wizard"
                  value={wizard.id}
                  checked={wizardId === wizard.id}
                  onChange={() => setWizardId(wizard.id)}
                  aria-labelledby={`wizard-choice-${wizard.id}`}
                  aria-describedby={wizard.description ? `wizard-choice-${wizard.id}-desc` : undefined}
                />
                <span className="wizard-choice-text">
                  <span id={`wizard-choice-${wizard.id}`} className="wizard-choice-title">
                    {wizard.title}
                  </span>
                  {wizard.description && (
                    <span id={`wizard-choice-${wizard.id}-desc`} className="wizard-choice-description">
                      {wizard.description}
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="wizard-nav">
        <button type="button" onClick={onCancel}>
          Back
        </button>
        <button type="button" onClick={() => onStart(lockedWizard?.id ?? wizardId)}>
          {lockedWizard ? 'Continue' : 'Start report'}
        </button>
      </div>
    </div>
  )
}

export default DuplicateCheck
