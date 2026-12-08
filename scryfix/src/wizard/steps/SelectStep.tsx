import { SCRYFALL_LANGUAGES } from '../../data/scryfallLanguages'
import type { WizardStepDef } from '../types'
import '../choice.css'

interface SelectStepProps {
  step: WizardStepDef & { kind: 'select' }
  value: string | undefined
  onChange: (value: string) => void
}

const LANGUAGE_OPTIONS = SCRYFALL_LANGUAGES.map((lang) => ({ value: lang.code, label: lang.name }))

function optionsFor(step: SelectStepProps['step']): { value: string; label: string }[] {
  if (step.options) return step.options.map((option) => ({ value: option, label: option }))
  return LANGUAGE_OPTIONS
}

// Radio buttons rather than a <select>: every choice is visible at once and easy to tap on a phone.
// A long list (the languages) is laid out as a grid of short buttons so it stays compact.
function SelectStep({ step, value, onChange }: SelectStepProps) {
  const options = optionsFor(step)
  const legendId = `step-${step.id}-legend`

  return (
    <fieldset
      className={options.length > 6 ? 'wizard-choice wizard-choice-grid' : 'wizard-choice'}
      role="radiogroup"
      aria-labelledby={legendId}
    >
      <legend id={legendId}>{step.label}</legend>
      <div className="wizard-choice-options">
        {options.map((option) => (
          <label key={option.value} className="wizard-choice-option">
            <input
              type="radio"
              name={step.id}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span className="wizard-choice-title">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export default SelectStep
