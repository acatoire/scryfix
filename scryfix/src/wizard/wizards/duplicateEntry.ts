import type { WizardConfig } from '../types'

// doc/project-plan.md §5.3 — the same printing is listed twice. The card picked in the lookup step
// is one entry; the other one is required, as a link or set + number, so the reviewer can compare.
export const duplicateEntryWizard: WizardConfig = {
  schemaVersion: '1.0',
  id: 'duplicate_entry',
  title: 'Duplicate entry',
  description: 'Scryfall lists this same printing twice, as two separate cards.',
  steps: [
    {
      kind: 'text',
      id: 'duplicate_of',
      label: 'The other entry: its Scryfall link, or its set code and collector number',
      required: true,
      placeholder: 'e.g. https://scryfall.com/card/afc/183 or AFC #183',
    },
    {
      kind: 'select',
      id: 'entry_to_keep',
      label: 'Which entry is the right one?',
      options: ['This one', 'The other one', 'Not sure'],
    },
    {
      kind: 'attachments',
      id: 'evidence',
      label: 'Optional: screenshot showing both entries',
    },
    {
      kind: 'textarea',
      id: 'description',
      label: 'Anything else to add? (optional)',
    },
  ],
}
