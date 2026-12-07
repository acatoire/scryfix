import type { Page } from '@playwright/test'
import { confirmCard, expect, lookUpCard, startWizard, test } from './support/test'

// From the home page to the wizard's first image step, with the photo page open.
async function openPhotoPage(page: Page) {
  await page.goto('./')
  await lookUpCard(page, 'https://scryfall.com/card/afc/183/cold-eyed-selkie')
  await confirmCard(page)
  await startWizard(page)
  await page.getByLabel('Which language has a wrong or missing image?').selectOption({ label: 'French' })
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Take a photo' }).click()
  return page.getByRole('dialog', { name: 'Take a photo of the card' })
}

// A 600 × 800 "photo" drawn in the page: a light card, tilted and keystoned, on a dark table.
const CARD_CORNERS = [
  [190, 150],
  [450, 180],
  [480, 640],
  [130, 600],
]
async function photoOfATiltedCard(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate((corners) => {
    const canvas = document.createElement('canvas')
    canvas.width = 600
    canvas.height = 800
    const context = canvas.getContext('2d')!
    context.fillStyle = '#23262e'
    context.fillRect(0, 0, 600, 800)
    context.fillStyle = '#e6dfc8'
    context.beginPath()
    corners.forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)))
    context.closePath()
    context.fill()
    return canvas.toDataURL('image/png')
  }, CARD_CORNERS)
  return Buffer.from(dataUrl.split(',')[1], 'base64')
}

// The camera is Chromium's fake device (playwright.config.ts): a moving test pattern, no hardware.
test('a photo taken on the photo page becomes the fix image of the report', async ({ page }) => {
  const photoPage = await openPhotoPage(page)
  await expect(photoPage.getByText(/out of its sleeve/)).toBeVisible()

  await photoPage.getByRole('button', { name: 'Open the camera' }).click()
  // The live picture is really running, not just an empty <video>.
  await expect
    .poll(() => photoPage.getByLabel('Camera preview').evaluate((video: HTMLVideoElement) => video.videoWidth))
    .toBeGreaterThan(0)

  // The shot goes to the corner editor; "Retake" there returns to the live picture.
  await photoPage.getByRole('button', { name: 'Take the photo' }).click()
  await expect(photoPage.getByRole('button', { name: 'Top-left corner' })).toBeVisible()
  await photoPage.getByRole('button', { name: 'Retake' }).click()

  await photoPage.getByRole('button', { name: 'Take the photo' }).click()
  await photoPage.getByRole('button', { name: 'Keep the whole photo' }).click()
  await expect(photoPage.getByAltText('The photo that will be added')).toBeVisible()
  await photoPage.getByRole('button', { name: 'Use this photo' }).click()

  // Back in the wizard: the photo is listed like an uploaded file, and it passed the image checks.
  await expect(photoPage).toBeHidden()
  await expect(page.locator('.wizard-attachments li')).toHaveCount(1)
  await expect(page.locator('.wizard-attachments li')).toContainText(/^photo-\d{8}-\d{6}\./)
  await expect(page.locator('.wizard-attachment-rejected')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled()
})

test('a card shot at an angle is found, adjusted with the arrows, then cropped and straightened', async ({ page }) => {
  const photoPage = await openPhotoPage(page)
  await photoPage
    .getByLabel('Use my camera app instead')
    .setInputFiles({ name: 'IMG_0042.png', mimeType: 'image/png', buffer: await photoOfATiltedCard(page) })

  // The proposal: each handle sits on the matching corner of the card, within 2% of the photo.
  await expect(photoPage.getByText(/The card was found/)).toBeVisible()
  const handle = (name: string) => photoPage.getByRole('button', { name: `${name} corner` })
  const position = (name: string) =>
    handle(name).evaluate((element: HTMLElement) => [parseFloat(element.style.left), parseFloat(element.style.top)])
  const names = ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left']
  for (const [index, name] of names.entries()) {
    const [left, top] = await position(name)
    expect(Math.abs(left - CARD_CORNERS[index][0] / 6)).toBeLessThan(2)
    expect(Math.abs(top - CARD_CORNERS[index][1] / 8)).toBeLessThan(2)
  }

  // Fine adjustment without dragging: pick a corner, press an arrow, it moves a hair.
  await photoPage.getByRole('combobox').selectOption({ label: 'Bottom-right' })
  await expect(handle('Bottom-right')).toHaveAttribute('aria-pressed', 'true')
  const [before] = await position('Bottom-right')
  await photoPage.getByRole('button', { name: 'Move corner right' }).click()
  const [after] = await position('Bottom-right')
  expect(after - before).toBeCloseTo(0.2, 5)
  await photoPage.getByRole('button', { name: 'Move corner left' }).click()

  await photoPage.getByRole('button', { name: 'Crop and straighten' }).click()

  // The result is the card alone, upright, in a card's proportions, with no table left in it.
  const result = photoPage.getByAltText('The photo that will be added')
  await expect(result).toBeVisible()
  const { ratio, corners } = await result.evaluate(async (image: HTMLImageElement) => {
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const at = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3))
    const w = canvas.width
    const h = canvas.height
    return {
      ratio: w / h,
      corners: [at(8, 8), at(w - 9, 8), at(w - 9, h - 9), at(8, h - 9), at(w >> 1, h >> 1)],
    }
  })
  expect(ratio).toBeCloseTo(63 / 88, 2)
  for (const [red] of corners) expect(red).toBeGreaterThan(200)

  await photoPage.getByRole('button', { name: 'Use this photo' }).click()
  await expect(page.locator('.wizard-attachments li')).toContainText('IMG_0042-cropped.jpg')
  await expect(page.locator('.wizard-attachment-rejected')).toHaveCount(0)
})

test('closing the photo page leaves the step untouched', async ({ page }) => {
  const photoPage = await openPhotoPage(page)
  await photoPage.getByRole('button', { name: 'Close' }).click()

  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.locator('.wizard-attachments li')).toHaveCount(0)
})
