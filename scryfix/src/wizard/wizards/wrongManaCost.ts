import type { WizardConfig } from '../types'

// doc/project-plan.md §5.3 — a wrong mana cost, mana value, colors or color identity. Values are
// short, so single-line text steps; the placeholder shows Scryfall's own {2}{U} notation.
export const wrongManaCostWizard: WizardConfig = {
  schemaVersion: '1.0',
  id: 'wrong_mana_cost',
  title: 'Wrong mana cost or color identity',
  description: 'Scryfall gives this card the wrong mana cost, mana value, colors or color identity.',
  steps: [
    {
      kind: 'select',
      id: 'field',
      label: 'What is wrong?',
      options: ['Mana cost', 'Mana value', 'Colors', 'Color identity'],
    },
    {
      kind: 'text',
      id: 'shown_value',
      label: 'What does Scryfall show?',
      required: true,
      placeholder: 'e.g. {2}{U}',
    },
    {
      kind: 'text',
      id: 'correct_value',
      label: 'What should it be?',
      required: true,
      placeholder: 'e.g. {1}{U}{U}',
    },
    {
      kind: 'attachments',
      id: 'evidence',
      label: 'Optional: photo or scan of the card, or a screenshot of an official source',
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
