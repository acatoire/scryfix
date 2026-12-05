// What an uploaded attachment must be before the wizard accepts it. Whatever is accepted here is
// committed to the reports repo for good, so this is the one place to keep it small and to keep
// out anything that isn't really an image.
//
// The report-PR CI check enforces the same limits on the PR itself (see
// doc/report-pr-validation.md) — keep the two in step, or the app will open PRs that CI rejects.

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

export type ImageFormat = 'png' | 'jpeg' | 'gif' | 'webp' | 'avif'

// One canonical, lower-case extension per format: a camera's `IMG_1234.JPG` and a `.jpeg` both end
// up as `.jpg`, so consumers (and the case-sensitive globs in stats-snapshot.yml) see one spelling.
export const FORMAT_EXTENSIONS: Record<ImageFormat, string> = {
  png: '.png',
  jpeg: '.jpg',
  gif: '.gif',
  webp: '.webp',
  avif: '.avif',
}

export const ACCEPTED_FORMATS_LABEL = 'PNG, JPEG, GIF, WebP or AVIF'

function startsWithBytes(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte)
}

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0))
}

// Identifies an image from its first bytes. `File.type` can't be used for this: the browser
// derives it from the file's extension, which is whatever the file happens to be called.
export function sniffImageFormat(bytes: Uint8Array): ImageFormat | null {
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (startsWithBytes(bytes, ascii('GIF87a')) || startsWithBytes(bytes, ascii('GIF89a'))) return 'gif'
  if (startsWithBytes(bytes, ascii('RIFF')) && startsWithBytes(bytes, ascii('WEBP'), 8)) return 'webp'
  if (
    startsWithBytes(bytes, ascii('ftyp'), 4) &&
    (startsWithBytes(bytes, ascii('avif'), 8) || startsWithBytes(bytes, ascii('avis'), 8))
  ) {
    return 'avif'
  }
  return null
}

export function formatBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`
}

export type AttachmentInspection = { ok: true; format: ImageFormat } | { ok: false; reason: string }

export async function inspectAttachmentFile(file: File): Promise<AttachmentInspection> {
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      reason: `is ${formatBytes(file.size)} — the limit is ${formatBytes(MAX_ATTACHMENT_BYTES)}. Resize or re-export it and try again.`,
    }
  }
  let format: ImageFormat | null
  try {
    format = sniffImageFormat(new Uint8Array(await file.slice(0, 16).arrayBuffer()))
  } catch {
    return { ok: false, reason: 'could not be read.' }
  }
  if (!format) {
    return { ok: false, reason: `is not a supported image — use ${ACCEPTED_FORMATS_LABEL}.` }
  }
  return { ok: true, format }
}
