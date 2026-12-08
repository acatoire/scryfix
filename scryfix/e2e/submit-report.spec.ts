import { TEST_TOKEN, UPSTREAM, USER } from './support/fakeGitHub'
import {
  confirmCard,
  connectGitHub,
  decodeJson,
  enterToken,
  expect,
  fillMissingImageWizard,
  letAMinutePass,
  lookUpCard,
  PNG,
  startWizard,
  submit,
  test,
} from './support/test'

test.beforeEach(async ({ page }) => {
  await page.clock.install()
  await page.goto('./')
})

test('a complete report goes out as one commit and one pull request', async ({ page, github }) => {
  await lookUpCard(page, 'selkie')
  await expect(page.getByRole('heading', { name: 'Cold-Eyed Selkie' })).toBeVisible()
  // The newest printing is shown first; the report is about the Commander one.
  await page.getByLabel('Set Switch').selectOption({ label: 'Forgotten Realms Commander (AFC) #183' })
  await confirmCard(page)

  await expect(page.getByText('No existing reports for this card.')).toBeVisible()
  await startWizard(page)
  await fillMissingImageWizard(page, {
    link: 'https://example.com/selkie-fr',
    description: 'The French printing shows the English image.',
  })
  await connectGitHub(page)

  // Nothing has been written yet: connecting only reads who the token belongs to.
  expect(github.writes).toEqual([])

  await letAMinutePass(page)
  await submit(page)

  await expect(page.getByText('Submitted!')).toBeVisible()
  await expect(page.getByRole('link', { name: 'View the pull request' })).toHaveAttribute(
    'href',
    `https://github.com/${UPSTREAM.owner}/${UPSTREAM.repo}/pull/100`,
  )

  // One fork, two blobs (report + image), one tree, one commit, one branch, one PR — in that order.
  expect(github.writes.map((write) => `${write.method} ${write.path.split('/').slice(-2).join('/')}`)).toEqual([
    'POST scryfix/forks',
    'POST git/blobs',
    'POST git/blobs',
    'POST git/trees',
    'POST git/commits',
    'POST git/refs',
    'POST scryfix/pulls',
  ])
  expect(github.commits.size).toBe(1)
  const [commit] = github.commits.values()
  const paths = Object.keys(commit.files)
  const reportPath = paths.find((path) => path.endsWith('.json'))!
  const report = decodeJson(commit.files[reportPath])
  const id = report.report_id as string

  expect(paths.sort()).toEqual([`reports/afc/183/${id}.json`, `reports/afc/183/${id}_fix_1.png`])
  expect(Buffer.from(commit.files[`reports/afc/183/${id}_fix_1.png`], 'base64').equals(PNG)).toBe(true)
  expect(report).toMatchObject({
    schema_version: '1.0',
    error_type: 'missing_image_language',
    card: { set: 'afc', collector_number: '183', name: 'Cold-Eyed Selkie', lang: 'en' },
    details: { affected_language: 'fr' },
    description: 'The French printing shows the English image.',
    fix_files: [{ type: 'image', path: `${id}_fix_1.png` }],
    external_refs: [{ source: 'example.com', url: 'https://example.com/selkie-fr' }],
    reporter: { github_username: USER },
    incomplete: false,
    missing: [],
  })

  expect(github.pullRequests).toHaveLength(1)
  expect(github.pullRequests[0]).toMatchObject({
    title: '[missing_image_language] Cold-Eyed Selkie (AFC #183)',
    base: 'main',
    headOwner: USER,
    headBranch: id,
  })
  // The token never shows up on the page.
  await expect(page.getByText(TEST_TOKEN)).toHaveCount(0)
})

test('a report without its fix image is submitted as incomplete', async ({ page, github }) => {
  await lookUpCard(page, 'https://scryfall.com/card/afc/183/cold-eyed-selkie')
  await confirmCard(page)
  await startWizard(page)
  await fillMissingImageWizard(page, { fixImage: false })

  await expect(page.getByText(/Incomplete report — missing/)).toBeVisible()
  await connectGitHub(page)
  await letAMinutePass(page)
  await submit(page)
  await expect(page.getByText('Submitted!')).toBeVisible()

  const [commit] = github.commits.values()
  expect(Object.keys(commit.files)).toHaveLength(1)
  expect(decodeJson(Object.values(commit.files)[0])).toMatchObject({
    incomplete: true,
    missing: ['fix_files'],
    fix_files: [],
  })
})

test('submitting within a minute of picking the card is held back, and nothing is sent', async ({ page, github }) => {
  await lookUpCard(page, 'ajani')
  await confirmCard(page)
  await startWizard(page)
  await fillMissingImageWizard(page)
  await connectGitHub(page)
  await submit(page)

  await expect(page.getByText(/That was quick/)).toBeVisible()
  expect(github.writes).toEqual([])

  await letAMinutePass(page)
  await submit(page)
  await expect(page.getByText('Submitted!')).toBeVisible()
  expect(github.pullRequests).toHaveLength(1)
})

test('a second report right after the first one has to wait five minutes', async ({ page, github }) => {
  async function report(query: string) {
    await lookUpCard(page, query)
    await confirmCard(page)
    await startWizard(page)
    await fillMissingImageWizard(page)
  }

  await report('ajani')
  await connectGitHub(page)
  await letAMinutePass(page)
  await submit(page)
  await expect(page.getByText('Submitted!')).toBeVisible()

  await page.getByRole('button', { name: 'Start a new report' }).click()
  await report('https://scryfall.com/card/afc/183/cold-eyed-selkie')
  await letAMinutePass(page)
  await submit(page)

  await expect(page.getByText(/already (submitted|opened)|wait/i).first()).toBeVisible()
  expect(github.pullRequests).toHaveLength(1)

  await page.clock.fastForward('05:00')
  await submit(page)
  await expect(page.getByText('Submitted!')).toBeVisible()
  expect(github.pullRequests).toHaveLength(2)
})

test('a token GitHub rejects is refused, and the report can still be downloaded as a zip', async ({ page, github }) => {
  await lookUpCard(page, 'ajani')
  await confirmCard(page)
  await startWizard(page)
  await fillMissingImageWizard(page)

  await enterToken(page, 'not-the-right-token')
  await expect(page.getByText(/GitHub did not accept that token/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Submit as GitHub PR' })).toHaveCount(0)

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download report (.zip)' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.zip$/)
  expect(github.writes).toEqual([])
})

test('a wrong-rules-text report goes out with the wrong and correct text, and no image', async ({ page, github }) => {
  await lookUpCard(page, 'https://scryfall.com/card/afc/183/cold-eyed-selkie')
  await confirmCard(page)
  await startWizard(page, 'Wrong rules text')

  const next = page.getByRole('button', { name: 'Next' })
  await page.getByRole('radio', { name: 'Flavor text' }).check()
  await next.click()
  // Both texts are required: the reviewer has to know exactly which words change.
  await expect(next).toBeDisabled()
  await page.getByLabel('What does Scryfall show? Copy the wrong part').fill('The sea keeps its secrets.')
  await next.click()
  await expect(next).toBeDisabled()
  await page.getByLabel('What should it say?').fill('The sea keeps all its secrets.')
  await next.click()
  await next.click() // evidence (optional)
  await next.click() // links (optional)
  await page.getByRole('button', { name: 'Review' }).click()

  await connectGitHub(page)
  await letAMinutePass(page)
  await submit(page)
  await expect(page.getByText('Submitted!')).toBeVisible()

  const [commit] = github.commits.values()
  const paths = Object.keys(commit.files)
  expect(paths).toHaveLength(1)
  const report = decodeJson(commit.files[paths[0]])
  expect(paths[0]).toBe(`reports/afc/183/${report.report_id}.json`)
  expect(report).toMatchObject({
    error_type: 'wrong_rules_text',
    details: {
      text_field: 'Flavor text',
      shown_text: 'The sea keeps its secrets.',
      correct_text: 'The sea keeps all its secrets.',
    },
    fix_files: [],
    incomplete: false,
  })
  expect(github.pullRequests[0].title).toBe('[wrong_rules_text] Cold-Eyed Selkie (AFC #183)')
})
