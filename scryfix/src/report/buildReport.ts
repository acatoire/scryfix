import type { ScryfallCard } from '../lib/scryfall'
import type { Attachment, WizardAnswers, WizardConfig } from '../wizard/types'
import { isStepMissing } from '../wizard/validation'
import { FORMAT_EXTENSIONS, type ImageFormat } from './attachmentRules'
import type { Report, ReportAttachmentItem } from './types'

// Steps whose ids map onto fixed report fields (doc/project-plan.md §5.1/§6) rather than the
// wizard-specific `details` bag.
const WELL_KNOWN_STEP_IDS = new Set(['fix_files', 'evidence', 'external_refs', 'description'])

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
}

// The sniffed format wins when there is one. The name/mime fallback only serves attachments built
// without going through the wizard's upload check, and is lower-cased so `.JPG` and `.jpg` can't
// both exist.
function extensionFor(file: File, format?: ImageFormat): string {
  if (format) return FORMAT_EXTENSIONS[format]
  const match = /\.[a-z0-9]+$/i.exec(file.name)
  return match ? match[0].toLowerCase() : MIME_EXTENSIONS[file.type] ?? '.png'
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

interface AttachmentsResult {
  items: ReportAttachmentItem[]
  files: { path: string; file: File }[]
}

function buildAttachments(
  attachments: Attachment[] | undefined,
  reportId: string,
  prefix: string,
  purpose?: string,
): AttachmentsResult {
  const files: { path: string; file: File }[] = []
  const items = (attachments ?? []).map((attachment, index): ReportAttachmentItem => {
    if (attachment.value.kind === 'url') {
      return { type: 'url', value: attachment.value.url }
    }
    const path = `${reportId}_${prefix}_${index + 1}${extensionFor(attachment.value.file, attachment.value.format)}`
    files.push({ path, file: attachment.value.file })
    return purpose ? { type: 'image', path, purpose } : { type: 'image', path }
  })
  return { items, files }
}

// A collector number is typed by hand for an unlisted printing, and people write the same one many
// ways: "287", "#287", "0287", "287/350", " 287 ". All of those must give the same folder key, or
// one printing ends up reported in several folders and the duplicate check sees none of them.
export function normalizeCollectorNumber(input: string): string {
  const number = input.trim().toLowerCase().replace(/^#/, '').split('/')[0].replace(/\s+/g, '')
  return number.replace(/^0+(?=.)/, '')
}

// Stable short key for an unlisted printing's folder (reports/_unlisted/{set}/{key}) — FNV-1a, sync so
// buildReport stays pure. Same printing always lands in the same folder, which is what lets the
// duplicate check spot a repeated report. It hashes name, set, collector number and language (the
// schema field is called `collector_number_hash` for historical reasons). A collision is harmless:
// files inside the folder are prefixed with their own report id.
export function unlistedKey(cardName: string, setCode: string, collectorNumber: string, lang: string): string {
  let hash = 0x811c9dc5
  const text = `${cardName.trim()}|${setCode.trim()}|${normalizeCollectorNumber(collectorNumber)}|${lang}`
  for (const char of text.toLowerCase()) {
    hash ^= char.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export interface BuildReportInput {
  reportId: string
  createdAt: string
  card: ScryfallCard
  wizard: WizardConfig
  answers: WizardAnswers
  skipped: Record<string, boolean>
}

export interface BuildReportResult {
  report: Report
  files: { path: string; file: File }[]
}

function unlistedFor(wizard: WizardConfig, card: ScryfallCard, answers: WizardAnswers): Report['unlisted'] {
  if (wizard.id !== 'unlisted_printing') {
    return { is_unlisted: false, set_code: null, collector_number_hash: null }
  }
  const setCode = ((answers.set_code as string | undefined) ?? '').trim().toLowerCase()
  const collectorNumber = ((answers.collector_number as string | undefined) ?? '').trim()
  const lang = (answers.affected_language as string | undefined) ?? card.lang
  return {
    is_unlisted: true,
    set_code: setCode,
    collector_number_hash: unlistedKey(card.name, setCode, collectorNumber, lang),
  }
}

export function buildReport({
  reportId,
  createdAt,
  card,
  wizard,
  answers,
  skipped,
}: BuildReportInput): BuildReportResult {
  const fixFiles = buildAttachments(
    answers.fix_files as Attachment[] | undefined,
    reportId,
    'fix',
    'correct_card_image',
  )
  const evidence = buildAttachments(answers.evidence as Attachment[] | undefined, reportId, 'evidence')

  const externalRefs = ((answers.external_refs as string[] | undefined) ?? []).map((url) => ({
    source: hostnameOf(url),
    url,
  }))

  const details: Record<string, unknown> = {}
  for (const step of wizard.steps) {
    if (WELL_KNOWN_STEP_IDS.has(step.id)) continue
    // Only select/textarea produce plain serializable values; attachments/urlList steps outside
    // the well-known ids don't exist in any current wizard, so there's nothing to map yet.
    if (step.kind === 'select' || step.kind === 'textarea' || step.kind === 'text' || step.kind === 'setCode') {
      const answer = answers[step.id]
      // Trimmed, and null when blank: `''` and `null` would otherwise both mean "not given",
      // depending on whether the field was ever touched.
      details[step.id] = typeof answer === 'string' ? answer.trim() || null : (answer ?? null)
    }
  }

  const missing = wizard.steps
    .filter((step) => isStepMissing(step, answers[step.id], skipped[step.id]))
    .map((step) => step.id)

  const report: Report = {
    schema_version: '1.0',
    report_id: reportId,
    created_at: createdAt,
    error_type: wizard.id,
    card: {
      set: card.set,
      collector_number: card.collector_number,
      scryfall_id: card.id,
      name: card.name,
      lang: card.lang,
      scryfall_url: card.scryfall_uri,
    },
    unlisted: unlistedFor(wizard, card, answers),
    details,
    description: ((answers.description as string | undefined) ?? '').trim(),
    evidence: evidence.items,
    fix_files: fixFiles.items,
    external_refs: externalRefs,
    reporter: { github_username: null },
    incomplete: missing.length > 0,
    missing,
  }

  return { report, files: [...fixFiles.files, ...evidence.files] }
}
