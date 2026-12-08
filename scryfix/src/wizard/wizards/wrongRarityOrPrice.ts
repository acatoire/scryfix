import type { WizardConfig } from '../types'

// doc/project-plan.md §5.3 — rarity is Scryfall's own data; prices come from the stores Scryfall
// pulls them from, so a price report is mostly useful when it is attached to the wrong printing
// (the description says so, to keep people from reporting ordinary market moves).
export const wrongRarityOrPriceWizard: WizardConfig = {
  schemaVersion: '1.0',
  id: 'wrong_rarity_or_price',
  title: 'Wrong rarity or price',
  description:
    'The rarity of this printing is wrong, or its price or store link belongs to another printing ' +
    '(prices themselves come from the stores and change daily).',
  steps: [
    {
      kind: 'select',
      id: 'field',
      label: 'What is wrong?',
      options: ['Rarity', 'Price (USD)', 'Price (EUR)', 'Price (MTGO tix)', 'Store link'],
    },
    {
      kind: 'text',
      id: 'shown_value',
      label: 'What does Scryfall show?',
      required: true,
      placeholder: 'e.g. Uncommon',
    },
    {
      kind: 'text',
      id: 'correct_value',
      label: 'What should it be?',
      required: true,
      placeholder: 'e.g. Rare',
    },
    {
      kind: 'attachments',
      id: 'evidence',
      label: 'Optional: photo of the card (rarity symbol) or a screenshot of the store page',
    },
    {
      kind: 'urlList',
      id: 'external_refs',
      label: 'Links to sources with the correct value (optional)',
    },
    {
      kind: 'textarea',
      id: 'description',
      label: 'Anything else to add? (optional)',
    },
  ],
}
