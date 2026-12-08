import { describe, expect, it } from 'vitest'
import { WIZARDS, getWizard } from './index'

describe('wizard registry', () => {
  it('has unique ids', () => {
    const ids = WIZARDS.map((w) => w.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('registers every planned wizard', () => {
    expect(WIZARDS.map((w) => w.id)).toEqual([
      'missing_image_language',
      'wrong_image_language',
      'unlisted_printing',
      'wrong_rules_text',
      'wrong_mana_cost',
      'wrong_rarity_or_price',
      'duplicate_entry',
      'other',
    ])
  })

  it('explains every wizard in the picker', () => {
    for (const wizard of WIZARDS) expect(wizard.description?.length).toBeGreaterThan(0)
  })

  it('asks for both the wrong and the correct value in the data wizards', () => {
    const pairs: Record<string, [string, string]> = {
      wrong_rules_text: ['shown_text', 'correct_text'],
      wrong_mana_cost: ['shown_value', 'correct_value'],
      wrong_rarity_or_price: ['shown_value', 'correct_value'],
    }
    for (const [id, stepIds] of Object.entries(pairs)) {
      for (const stepId of stepIds) {
        expect(getWizard(id)!.steps.find((s) => s.id === stepId)).toMatchObject({ required: true })
      }
      expect(getWizard(id)!.steps.some((s) => s.id === 'fix_files')).toBe(false)
    }
    expect(getWizard('duplicate_entry')!.steps.find((s) => s.id === 'duplicate_of')).toMatchObject({
      kind: 'text',
      required: true,
    })
  })

  it('looks a wizard up by id', () => {
    expect(getWizard('other')?.title).toBe('Other data error')
    expect(getWizard('nope')).toBeUndefined()
  })

  it('requires fix files for image wizards and a description for other', () => {
    for (const id of ['missing_image_language', 'wrong_image_language', 'unlisted_printing']) {
      const fix = getWizard(id)!.steps.find((s) => s.id === 'fix_files')
      expect(fix).toMatchObject({ kind: 'attachments', required: true })
    }
    expect(getWizard('other')!.steps.find((s) => s.id === 'description')).toMatchObject({ required: true })
  })
})
