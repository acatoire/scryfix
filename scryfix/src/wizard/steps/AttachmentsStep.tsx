import { lazy, Suspense, useState } from 'react'
import { isCameraSupported } from '../../camera/camera'
import { ACCEPTED_FORMATS_LABEL, MAX_ATTACHMENT_BYTES, formatBytes, inspectAttachmentFile } from '../../report/attachmentRules'
import type { Attachment, WizardStepDef } from '../types'
import { INVALID_URL_MESSAGE, parseHttpUrl } from '../url'

// Its own chunk: only someone who taps "Take a photo" downloads the camera page.
const PhotoCapture = lazy(() => import('../../camera/PhotoCapture'))

interface AttachmentsStepProps {
  step: WizardStepDef & { kind: 'attachments' }
  value: Attachment[] | undefined
  onChange: (value: Attachment[]) => void
}

function AttachmentsStep({ step, value = [], onChange }: AttachmentsStepProps) {
  const [urlDraft, setUrlDraft] = useState('')
  const [rejected, setRejected] = useState<string[]>([])
  const [urlError, setUrlError] = useState<string | null>(null)
  const [takingPhoto, setTakingPhoto] = useState(false)

  // `accept="image/*"` on the input is only a hint to the file picker — every file is checked
  // here (size, and that its content really is an image) before it can reach the report.
  async function addFiles(files: File[]) {
    const added: Attachment[] = []
    const problems: string[] = []
    for (const file of files) {
      const inspection = await inspectAttachmentFile(file)
      if (inspection.ok) {
        added.push({
          id: crypto.randomUUID(),
          value: { kind: 'file', file, previewUrl: URL.createObjectURL(file), format: inspection.format },
        })
      } else {
        problems.push(`${file.name} ${inspection.reason}`)
      }
    }
    setRejected(problems)
    if (added.length > 0) onChange([...value, ...added])
  }

  function addUrl() {
    if (!urlDraft.trim()) return
    const url = parseHttpUrl(urlDraft)
    if (!url) {
      setUrlError(INVALID_URL_MESSAGE)
      return
    }
    const alreadyListed = value.some((item) => item.value.kind === 'url' && item.value.url === url)
    if (!alreadyListed) onChange([...value, { id: crypto.randomUUID(), value: { kind: 'url', url } }])
    setUrlDraft('')
    setUrlError(null)
  }

  function remove(id: string) {
    const attachment = value.find((item) => item.id === id)
    if (attachment?.value.kind === 'file') URL.revokeObjectURL(attachment.value.previewUrl)
    onChange(value.filter((item) => item.id !== id))
  }

  return (
    <div className="wizard-field">
      <span>
        {step.label}
        {step.required && <span className="wizard-required"> (required)</span>}
      </span>
      {step.help && <p className="github-connect-hint">{step.help}</p>}

      {value.length > 0 && (
        <ul className="wizard-attachments">
          {value.map((attachment) => (
            <li key={attachment.id}>
              {attachment.value.kind === 'file' ? (
                <>
                  <img src={attachment.value.previewUrl} alt="" width={48} height={67} />
                  <span>{attachment.value.file.name}</span>
                </>
              ) : (
                <a href={attachment.value.url} target="_blank" rel="noreferrer">
                  {attachment.value.url}
                </a>
              )}
              <button type="button" onClick={() => remove(attachment.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="wizard-attachment-add">
        <label className="wizard-file-button">
          Upload image
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => {
              // Copied out before the input is cleared: `files` is a live list that empties with it.
              const files = Array.from(event.target.files ?? [])
              event.target.value = ''
              void addFiles(files)
            }}
          />
        </label>
        {isCameraSupported() && (
          <button type="button" onClick={() => setTakingPhoto(true)}>
            Take a photo
          </button>
        )}
        <span>or</span>
        <input
          type="url"
          value={urlDraft}
          onChange={(event) => {
            setUrlDraft(event.target.value)
            setUrlError(null)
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
      <p className="wizard-attachment-hint">
        {ACCEPTED_FORMATS_LABEL}, up to {formatBytes(MAX_ATTACHMENT_BYTES)} each.
      </p>
      {takingPhoto && (
        <Suspense fallback={null}>
          <PhotoCapture
            onClose={() => setTakingPhoto(false)}
            onCapture={(file) => {
              setTakingPhoto(false)
              void addFiles([file])
            }}
          />
        </Suspense>
      )}
      {urlError && (
        <p className="wizard-error" role="alert">
          {urlError}
        </p>
      )}
      {rejected.length > 0 && (
        <ul className="wizard-error wizard-attachment-rejected" role="alert">
          {rejected.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default AttachmentsStep
