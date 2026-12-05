import { useState } from 'react'
import type { WizardStepDef } from '../types'
import { INVALID_URL_MESSAGE, parseHttpUrl } from '../url'

interface UrlListStepProps {
  step: WizardStepDef & { kind: 'urlList' }
  value: string[] | undefined
  onChange: (value: string[]) => void
}

function UrlListStep({ step, value = [], onChange }: UrlListStepProps) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  function addUrl() {
    if (!draft.trim()) return
    const url = parseHttpUrl(draft)
    if (!url) {
      setError(INVALID_URL_MESSAGE)
      return
    }
    // The same link twice adds nothing — drop it quietly rather than list it again.
    if (!value.includes(url)) onChange([...value, url])
    setDraft('')
    setError(null)
  }

  return (
    <div className="wizard-field">
      <span>{step.label}</span>
      {value.length > 0 && (
        <ul className="wizard-url-list">
          {value.map((url, index) => (
            <li key={url}>
              <a href={url} target="_blank" rel="noreferrer">
                {url}
              </a>
              <button type="button" onClick={() => onChange(value.filter((_, i) => i !== index))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="wizard-url-add">
        <input
          type="url"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            setError(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              addUrl()
            }
          }}
          placeholder="https://…"
        />
        <button type="button" onClick={addUrl}>
          Add link
        </button>
      </div>
      {error && (
        <p className="wizard-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export default UrlListStep
