import { useEffect, useRef } from 'react'

interface ImageLightboxProps {
  url: string
  onClose: () => void
}

// A modal in behaviour, so it has to act like one for keyboard and screen-reader users too:
// announced as a dialog, focused when it opens, closed by Escape, and focus handed back to
// whatever opened it (the thumbnail) when it goes away.
function ImageLightbox({ url, onClose }: ImageLightboxProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    return () => opener?.focus()
  }, [])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  return (
    <div className="image-lightbox" role="dialog" aria-modal="true" aria-label="Image preview" onClick={onClose}>
      <button ref={closeButtonRef} type="button" className="image-lightbox-close" onClick={onClose}>
        Close
      </button>
      <img src={url} alt="" />
    </div>
  )
}

export default ImageLightbox
