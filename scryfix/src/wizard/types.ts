// Wizard Engine types — see doc/project-plan.md §5. New wizards are added as a config object
// using these step kinds, without touching the engine or step components.

import type { ImageFormat } from '../report/attachmentRules'

// `format` is what the file's content really is (sniffed when it was added, see
// report/attachmentRules.ts) — it decides the extension the file is committed under, not the name
// the user's file happened to have.
export type AttachmentValue =
  | { kind: 'file'; file: File; previewUrl: string; format?: ImageFormat }
  | { kind: 'url'; url: string }

export interface Attachment {
  id: string
  value: AttachmentValue
}

export type WizardStepDef =
  | { kind: 'select'; id: string; label: string; optionsSource?: 'scryfallLanguages'; options?: string[] }
  | { kind: 'text'; id: string; label: string; required?: boolean; placeholder?: string }
  | { kind: 'setCode'; id: string; label: string; required?: boolean }
  | { kind: 'textarea'; id: string; label: string; required?: boolean }
  | { kind: 'attachments'; id: string; label: string; required?: boolean; help?: string }
  | { kind: 'urlList'; id: string; label: string }

export interface WizardConfig {
  schemaVersion: '1.0'
  id: string
  title: string
  // One or two sentences under the title in the wizard picker: when this is the right report.
  description?: string
  steps: WizardStepDef[]
}

export type WizardAnswerValue = string | Attachment[] | string[]

export type WizardAnswers = Record<string, WizardAnswerValue>
