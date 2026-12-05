import { useEffect, useRef, useState } from 'react'
import type { ScryfallCard } from '../lib/scryfall'
import LanguagePreview from './LanguagePreview'
import AttachmentsStep from './steps/AttachmentsStep'
import SelectStep from './steps/SelectStep'
import SetCodeStep from './steps/SetCodeStep'
import TextareaStep from './steps/TextareaStep'
import TextStep from './steps/TextStep'
import UrlListStep from './steps/UrlListStep'
import type { Attachment, WizardAnswers, WizardConfig, WizardStepDef } from './types'
import { canSkipAsIncomplete, isStepAnswered } from './validation'
import WizardSummary, { type BatchEntry, type SharedAnswers } from './WizardSummary'
import './WizardEngine.css'

interface WizardEngineProps {
  config: WizardConfig
  card: ScryfallCard
  onExit: () => void
  // When the wizard started (ms epoch) — feeds the minimum-duration anti-spam gate. Defaults to
  // mount time; ReportHome passes the card-confirmation time of the batch's first card, so the
  // duplicate check counts too and extra cards don't reset the clock.
  startedAt?: number
  // Pre-filled answers for the 2nd+ card of a multi-card report (shared description/links).
  initialAnswers?: WizardAnswers
  batch?: BatchEntry[]
  onAddCard?: (entry: BatchEntry, shared: SharedAnswers) => void
}

function WizardEngine({ config, card, onExit, startedAt, initialAnswers, batch = [], onAddCard }: WizardEngineProps) {
  const [mountedAt] = useState(() => Date.now())
  const [stepIndex, setStepIndex] = useState(0)
  const [answers, setAnswers] = useState<WizardAnswers>(initialAnswers ?? {})
  const [skipped, setSkipped] = useState<Record<string, boolean>>({})
  const [done, setDone] = useState(false)

  // Each uploaded file holds an object URL for its preview, and the browser keeps the file's bytes
  // alive until that URL is revoked. Removing one attachment revokes its own; this covers every
  // other way out of the wizard (cancel, "Start a new report", navigating away). A ref, because the
  // cleanup must see the answers as they are at unmount, not as they were at mount.
  const answersRef = useRef(answers)
  useEffect(() => {
    answersRef.current = answers
  }, [answers])
  useEffect(
    () => () => {
      for (const value of Object.values(answersRef.current)) {
        if (!Array.isArray(value)) continue
        for (const item of value) {
          if (typeof item === 'object' && item.value.kind === 'file') URL.revokeObjectURL(item.value.previewUrl)
        }
      }
    },
    [],
  )

  const step = config.steps[stepIndex]
  const isLastStep = stepIndex === config.steps.length - 1
  const canAdvance = isStepAnswered(step, answers[step.id], skipped[step.id])
  // Persists as a right-side preview across every step of the wizard, not just while this
  // particular select step is on screen — any wizard with a language step gets it for free.
  const languageStep = config.steps.find(
    (s): s is WizardStepDef & { kind: 'select' } => s.kind === 'select' && s.optionsSource === 'scryfallLanguages',
  )

  function setAnswer(id: string, value: WizardAnswers[string]) {
    setAnswers((prev) => ({ ...prev, [id]: value }))
  }

  function setAttachments(id: string, value: Attachment[]) {
    setAnswer(id, value)
    if (value.length > 0) setSkipped((prev) => ({ ...prev, [id]: false }))
  }

  if (done) {
    return (
      <WizardSummary
        config={config}
        card={card}
        answers={answers}
        skipped={skipped}
        onExit={onExit}
        startedAt={startedAt ?? mountedAt}
        batch={batch}
        onAddCard={onAddCard}
      />
    )
  }

  return (
    <div className="wizard">
      <p className="wizard-card-context">
        Reporting on <strong>{card.name}</strong> — {card.set_name} ({card.set.toUpperCase()}) #
        {card.collector_number} · {card.lang}
      </p>
      <h2>{config.title}</h2>
      <p className="wizard-progress">
        Step {stepIndex + 1} of {config.steps.length}
      </p>

      <div className={languageStep ? 'wizard-body wizard-body-with-preview' : 'wizard-body'}>
        <div className="wizard-main">
          {step.kind === 'select' && (
            <SelectStep
              step={step}
              value={answers[step.id] as string | undefined}
              onChange={(value) => setAnswer(step.id, value)}
            />
          )}
          {step.kind === 'text' && (
            <TextStep
              step={step}
              value={answers[step.id] as string | undefined}
              onChange={(value) => setAnswer(step.id, value)}
            />
          )}
          {step.kind === 'setCode' && (
            <SetCodeStep
              step={step}
              value={answers[step.id] as string | undefined}
              onChange={(value) => setAnswer(step.id, value)}
            />
          )}
          {step.kind === 'textarea' && (
            <TextareaStep
              step={step}
              value={answers[step.id] as string | undefined}
              onChange={(value) => setAnswer(step.id, value)}
            />
          )}
          {step.kind === 'attachments' && (
            <>
              <AttachmentsStep
                step={step}
                value={answers[step.id] as Attachment[] | undefined}
                onChange={(value) => setAttachments(step.id, value)}
              />
              {/* Only offered while the step is empty: "I don't have this" next to an uploaded file
                  would be a contradiction. */}
              {canSkipAsIncomplete(step) && ((answers[step.id] as Attachment[] | undefined) ?? []).length === 0 && (
                <label className="wizard-skip-incomplete">
                  <input
                    type="checkbox"
                    checked={skipped[step.id] ?? false}
                    onChange={(event) =>
                      setSkipped((prev) => ({ ...prev, [step.id]: event.target.checked }))
                    }
                  />
                  I don't have this yet — submit as incomplete and let the community add it later
                </label>
              )}
            </>
          )}
          {step.kind === 'urlList' && (
            <UrlListStep
              step={step}
              value={answers[step.id] as string[] | undefined}
              onChange={(value) => setAnswer(step.id, value)}
            />
          )}

          <div className="wizard-nav">
            <button type="button" onClick={() => (stepIndex === 0 ? onExit() : setStepIndex((i) => i - 1))}>
              {stepIndex === 0 ? 'Cancel' : 'Back'}
            </button>
            <button
              type="button"
              disabled={!canAdvance}
              onClick={() => (isLastStep ? setDone(true) : setStepIndex((i) => i + 1))}
            >
              {isLastStep ? 'Review' : 'Next'}
            </button>
          </div>
        </div>

        {languageStep && (
          <LanguagePreview card={card} language={answers[languageStep.id] as string | undefined} />
        )}
      </div>
    </div>
  )
}

export default WizardEngine
