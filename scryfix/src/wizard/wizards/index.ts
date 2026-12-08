import type { WizardConfig } from '../types'
import { duplicateEntryWizard } from './duplicateEntry'
import { missingImageLanguageWizard } from './missingImageLanguage'
import { otherWizard } from './other'
import { unlistedPrintingWizard } from './unlistedPrinting'
import { wrongImageLanguageWizard } from './wrongImageLanguage'
import { wrongManaCostWizard } from './wrongManaCost'
import { wrongRarityOrPriceWizard } from './wrongRarityOrPrice'
import { wrongRulesTextWizard } from './wrongRulesText'

// Order is the order of the choices on the duplicate-check screen; `other` stays last.
export const WIZARDS: WizardConfig[] = [
  missingImageLanguageWizard,
  wrongImageLanguageWizard,
  unlistedPrintingWizard,
  wrongRulesTextWizard,
  wrongManaCostWizard,
  wrongRarityOrPriceWizard,
  duplicateEntryWizard,
  otherWizard,
]

export function getWizard(id: string): WizardConfig | undefined {
  return WIZARDS.find((wizard) => wizard.id === id)
}
