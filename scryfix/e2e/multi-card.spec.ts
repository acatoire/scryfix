import { USER } from './support/fakeGitHub'
import {
  confirmCard,
  connectGitHub,
  decodeJson,
  expect,
  fillMissingImageWizard,
  letAMinutePass,
  lookUpCard,
  startWizard,
  submit,
  test,
} from './support/test'

test('two cards with the same problem go out as one pull request with one commit', async ({ page, github }) => {
  await page.clock.install()
  await page.goto('./')

  await lookUpCard(page, 'ajani')
  await confirmCard(page)
  await startWizard(page)
  await fillMissingImageWizard(page, { description: 'Same missing image on both.' })
  await page.getByRole('button', { name: 'Add another card to this report' }).click()

  await expect(page.getByText(/Multi-card report: 1 card queued/)).toBeVisible()
  await lookUpCard(page, 'https://scryfall.com/card/afc/183/cold-eyed-selkie')
  await confirmCard(page)

  // The second card is checked for known reports too, but keeps the first card's kind of problem.
  await expect(page.getByText('No existing reports for this card.')).toBeVisible()
  await expect(page.getByLabel('What kind of problem is it?')).toHaveCount(0)
  await page.getByRole('button', { name: 'Continue' }).click()

  // The shared description is carried over; the rest is asked again.
  await page.getByLabel('Which language has a wrong or missing image?').selectOption({ label: 'French' })
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByLabel(/I don't have this yet/).check()
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByLabel(/Anything else to add/)).toHaveValue('Same missing image on both.')
  await page.getByRole('button', { name: 'Review' }).click()
  await expect(page.getByText(/1 other card queued \(Ajani, the Greathearted\)/)).toBeVisible()

  await connectGitHub(page)
  await letAMinutePass(page)
  await submit(page)
  await expect(page.getByText('Submitted!')).toBeVisible()

  expect(github.commits.size).toBe(1)
  expect(github.pullRequests).toHaveLength(1)
  expect(github.pullRequests[0].title).toBe(
    '[missing_image_language] 2 cards: Ajani, the Greathearted, Cold-Eyed Selkie',
  )
  const [commit] = github.commits.values()
  const folders = Object.keys(commit.files).map((path) => path.split('/').slice(0, 3).join('/'))
  expect([...new Set(folders)].sort()).toEqual(['reports/afc/183', 'reports/war/184'])
  const reports = Object.entries(commit.files)
    .filter(([path]) => path.endsWith('.json'))
    .map(([, content]) => decodeJson(content))
  expect(reports).toHaveLength(2)
  for (const report of reports) {
    expect(report).toMatchObject({ description: 'Same missing image on both.', reporter: { github_username: USER } })
  }

  // Both cards now know about the pull request, not only the first one.
  await page.getByRole('button', { name: 'Start a new report' }).click()
  await lookUpCard(page, 'https://scryfall.com/card/afc/183/cold-eyed-selkie')
  await confirmCard(page)
  await expect(page.getByText('Open PR')).toHaveCount(1)
})
