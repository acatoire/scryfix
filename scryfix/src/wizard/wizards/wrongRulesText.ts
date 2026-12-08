import type { WizardConfig } from '../types'

// doc/project-plan.md §5.3 — the card's text on Scryfall is wrong. "Shown" and "should be" are both
// required: a reviewer can only fix the text if the report says exactly which words change.
export const wrongRulesTextWizard: WizardConfig = {
  schemaVersion: '1.0',
  id: 'wrong_rules_text',
  title: 'Wrong rules text',
  description:
    'The text Scryfall gives for this card is wrong: its Oracle (rules) text, the text printed on this ' +
    'printing or translation, or its flavor text.',
  steps: [
    {
      kind: 'select',
      id: 'text_field',
      label: 'Which text is wrong?',
      options: ['Oracle text (current rules wording)', 'Printed text (as on this printing)', 'Flavor text'],
    },
    {
      kind: 'textarea',
      id: 'shown_text',
      label: 'What does Scryfall show? Copy the wrong part',
      required: true,
    },
    {
      kind: 'textarea',
      id: 'correct_text',
      label: 'What should it say?',
      required: true,
    },
    {
      kind: 'attachments',
      id: 'evidence',
      label: 'Optional: photo or scan of the card, or a screenshot of an official source',
    },
    {
      kind: 'urlList',
      id: 'external_refs',
      label: 'Links to sources with the correct text (optional — Gatherer, an official article…)',
    },
    {
      kind: 'textarea',
      id: 'description',
      label: 'Anything else to add? (optional)',
    },
  ],
}
