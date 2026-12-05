import type { Attachment, WizardAnswerValue, WizardStepDef } from './types'

// `skippedAsIncomplete` lets a user move past a required attachments step (e.g. "fix_files") without
// providing one, marking the report incomplete for the community to fill in later — only meaningful
// for required attachments steps, ignored otherwise.
export function isStepAnswered(
  step: WizardStepDef,
  value: WizardAnswerValue | undefined,
  skippedAsIncomplete = false,
): boolean {
  switch (step.kind) {
    case 'select':
      return typeof value === 'string' && value.trim().length > 0
    case 'text':
    case 'setCode':
    case 'textarea':
      return !step.required || (typeof value === 'string' && value.trim().length > 0)
    case 'attachments':
      return (
        !step.required ||
        skippedAsIncomplete ||
        (Array.isArray(value) && (value as Attachment[]).length > 0)
      )
    case 'urlList':
      return true
  }
}

export function canSkipAsIncomplete(step: WizardStepDef): boolean {
  return step.kind === 'attachments' && Boolean(step.required)
}

// A step counts as missing only if it was skipped *and* really is empty. The engine unticks the
// "submit as incomplete" box when something is added, but the report must not depend on that:
// `incomplete: true, missing: ["fix_files"]` next to a non-empty `fix_files` is a contradiction
// reviewers and consumers would both trip on.
export function isStepMissing(
  step: WizardStepDef,
  value: WizardAnswerValue | undefined,
  skippedAsIncomplete = false,
): boolean {
  if (!skippedAsIncomplete || !canSkipAsIncomplete(step)) return false
  return !(Array.isArray(value) && value.length > 0)
}
