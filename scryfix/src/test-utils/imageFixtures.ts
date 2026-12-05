// Files whose first bytes are a real image signature — the wizard sniffs content before accepting
// an upload (report/attachmentRules.ts), so `new File(['data'], 'x.png')` is rejected as not an image.

export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
export const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])

export function pngFile(name = 'card.png'): File {
  return new File([PNG_BYTES], name, { type: 'image/png' })
}

export function jpegFile(name = 'card.jpg'): File {
  return new File([JPEG_BYTES], name, { type: 'image/jpeg' })
}
