import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { WizardStepDef } from '../types'
import SelectStep from './SelectStep'

const step: WizardStepDef & { kind: 'select' } = {
  kind: 'select',
  id: 'affected_language',
  label: 'Which language?',
  optionsSource: 'scryfallLanguages',
}

describe('SelectStep', () => {
  it('renders a radio group named by the label, with nothing chosen yet', () => {
    render(<SelectStep step={step} value={undefined} onChange={() => {}} />)
    expect(screen.getByRole('radiogroup', { name: 'Which language?' })).toBeInTheDocument()
    expect(screen.getAllByRole('radio').every((radio) => !(radio as HTMLInputElement).checked)).toBe(true)
  })

  it('lists Scryfall languages as a compact grid of radios', () => {
    render(<SelectStep step={step} value={undefined} onChange={() => {}} />)
    expect(screen.getByRole('radio', { name: 'French' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup')).toHaveClass('wizard-choice-grid')
  })

  it('calls onChange with the chosen language code', async () => {
    const onChange = vi.fn()
    render(<SelectStep step={step} value={undefined} onChange={onChange} />)

    await userEvent.click(screen.getByRole('radio', { name: 'French' }))

    expect(onChange).toHaveBeenCalledWith('fr')
  })

  it('reflects the current value', () => {
    render(<SelectStep step={step} value="fr" onChange={() => {}} />)
    expect(screen.getByRole('radio', { name: 'French' })).toBeChecked()
  })

  it('uses static options when the step provides them, as a plain list', async () => {
    const onChange = vi.fn()
    render(
      <SelectStep
        step={{ kind: 'select', id: 'category_hint', label: 'Category', options: ['Type line', 'Other'] }}
        value={undefined}
        onChange={onChange}
      />,
    )

    expect(screen.queryByRole('radio', { name: 'French' })).not.toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Category' })).not.toHaveClass('wizard-choice-grid')
    await userEvent.click(screen.getByText('Type line'))
    expect(onChange).toHaveBeenCalledWith('Type line')
  })
})
