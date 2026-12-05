import {
  confirmCard,
  connectGitHub,
  enterToken,
  expect,
  fillMissingImageWizard,
  letAMinutePass,
  lookUpCard,
  startWizard,
  submit,
  test,
} from './support/test'

test.beforeEach(async ({ page }) => {
  await page.clock.install()
  await page.goto('./')
})

test('an open report on the card is shown before reporting, and can be confirmed with a 👍 and a comment', async ({
  page,
  github,
}) => {
  const existing = github.seedPullRequest({
    title: '[missing_image_language] Cold-Eyed Selkie (AFC #183)',
    files: ['reports/afc/183/abc.json', 'reports/afc/183/abc_fix_1.png'],
  })
  github.seedPullRequest({ title: 'chore: bump dependencies', files: ['scryfix/package.json'] })

  await lookUpCard(page, 'https://scryfall.com/card/afc/183/cold-eyed-selkie')
  await confirmCard(page)

  await expect(page.getByText('Open PR')).toHaveCount(1)
  await expect(page.getByRole('link', { name: existing.title })).toBeVisible()

  await page.getByRole('button', { name: '👍 Still present' }).click()
  await enterToken(page)
  await page.getByLabel('Add a short comment (optional)').fill('Still wrong today.')
  await page.getByRole('button', { name: 'Send confirmation' }).click()

  await expect(page.getByText(/thanks for confirming/)).toBeVisible()
  expect(github.reactions).toEqual([{ issue: existing.number, content: '+1' }])
  expect(github.comments).toEqual([{ issue: existing.number, body: 'Still wrong today.' }])
  // Confirming files nothing new.
  expect(github.pullRequests).toHaveLength(2)
  expect(github.commits.size).toBe(0)
})

test('a report just submitted is known the next time its card is looked up, and listed on the dashboard', async ({
  page,
}) => {
  await lookUpCard(page, 'ajani')
  await confirmCard(page)
  await expect(page.getByText('No existing reports for this card.')).toBeVisible()
  await startWizard(page)
  await fillMissingImageWizard(page, { description: 'No Japanese image.', language: 'Japanese' })
  await connectGitHub(page)
  await letAMinutePass(page)
  await submit(page)
  await expect(page.getByText('Submitted!')).toBeVisible()

  await page.getByRole('button', { name: 'Start a new report' }).click()
  await lookUpCard(page, 'ajani')
  await confirmCard(page)
  await expect(page.getByRole('link', { name: '[missing_image_language] Ajani, the Greathearted (WAR #184)' })).toBeVisible()

  await page.getByRole('link', { name: 'Stats dashboard' }).click()
  const row = page.getByRole('row', { name: /Ajani, the Greathearted \(WAR #184\)/ })
  await expect(row.getByTitle('Ready for review')).toBeVisible()

  // The report view reads the report and its image back from the contributor's branch.
  await row.getByRole('link', { name: 'View in app' }).click()
  await expect(page.getByText('No Japanese image.')).toBeVisible()
  const image = page.locator('img[src*="raw.githubusercontent.com"]').first()
  await expect(image).toBeVisible()
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
})

test('the dashboard lists report pull requests only, and survives an unreadable one', async ({ page, github }) => {
  github.seedPullRequest({ title: 'chore: bump dependencies', files: ['scryfix/package.json'] })
  github.seedPullRequest({ title: '[other] Broken report', files: ['reports/afc/183/broken.json'] })

  await page.getByRole('link', { name: 'Stats dashboard' }).click()

  await expect(page.getByLabel('Unreadable report')).toBeVisible()
  await expect(page.getByText('[other] Broken report')).toBeVisible()
  await expect(page.getByText('chore: bump dependencies')).toHaveCount(0)
})
