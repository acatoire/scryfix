import { confirmCard, expect, lookUpCard, startWizard, test } from './support/test'

// The camera is Chromium's fake device (playwright.config.ts): a moving test pattern, no hardware.
test('a photo taken on the photo page becomes the fix image of the report', async ({ page }) => {
  await page.goto('./')
  await lookUpCard(page, 'https://scryfall.com/card/afc/183/cold-eyed-selkie')
  await confirmCard(page)
  await startWizard(page)
  await page.getByLabel('Which language has a wrong or missing image?').selectOption({ label: 'French' })
  await page.getByRole('button', { name: 'Next' }).click()

  await page.getByRole('button', { name: 'Take a photo' }).click()
  const photoPage = page.getByRole('dialog', { name: 'Take a photo of the card' })
  await expect(photoPage.getByText(/out of its sleeve/)).toBeVisible()

  await photoPage.getByRole('button', { name: 'Open the camera' }).click()
  // The live picture is really running, not just an empty <video>.
  await expect
    .poll(() => photoPage.getByLabel('Camera preview').evaluate((video: HTMLVideoElement) => video.videoWidth))
    .toBeGreaterThan(0)

  await photoPage.getByRole('button', { name: 'Take the photo' }).click()
  await expect(photoPage.getByAltText('The photo you just took')).toBeVisible()

  await photoPage.getByRole('button', { name: 'Retake' }).click()
  await photoPage.getByRole('button', { name: 'Take the photo' }).click()
  await photoPage.getByRole('button', { name: 'Use this photo' }).click()

  // Back in the wizard: the photo is listed like an uploaded file, and it passed the image checks.
  await expect(photoPage).toBeHidden()
  await expect(page.locator('.wizard-attachments li')).toHaveCount(1)
  await expect(page.locator('.wizard-attachments li')).toContainText(/^photo-\d{8}-\d{6}\./)
  await expect(page.locator('.wizard-attachment-rejected')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled()
})

test('closing the photo page leaves the step untouched', async ({ page }) => {
  await page.goto('./')
  await lookUpCard(page, 'https://scryfall.com/card/afc/183/cold-eyed-selkie')
  await confirmCard(page)
  await startWizard(page)
  await page.getByLabel('Which language has a wrong or missing image?').selectOption({ label: 'French' })
  await page.getByRole('button', { name: 'Next' }).click()

  await page.getByRole('button', { name: 'Take a photo' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.locator('.wizard-attachments li')).toHaveCount(0)
})
