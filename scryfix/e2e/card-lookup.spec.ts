import { confirmCard, expect, lookUpCard, startWizard, test } from './support/test'

test.beforeEach(async ({ page }) => {
  await page.goto('./')
})

test('a card that does not exist is reported as such, and another search still works', async ({ page }) => {
  await lookUpCard(page, 'https://scryfall.com/card/afc/999/nothing-here')
  await expect(page.locator('.card-lookup-error')).toBeVisible()

  await lookUpCard(page, 'no such card anywhere')
  await expect(page.locator('.card-lookup-error')).toBeVisible()

  await lookUpCard(page, 'ajani')
  await expect(page.getByRole('heading', { name: 'Ajani, the Greathearted' })).toBeVisible()
})

test('a printing can be picked by set and by language before reporting', async ({ page }) => {
  await lookUpCard(page, 'selkie')
  await page.getByLabel('Set Switch').selectOption({ label: 'Forgotten Realms Commander (AFC) #183' })
  await page.getByLabel('Language Switch').selectOption('fr')
  await confirmCard(page)

  await expect(page.getByText(/Forgotten Realms Commander \(AFC\) #\s*183 · fr/)).toBeVisible()
})

test('the unlisted-printing wizard verifies the set code against Scryfall', async ({ page }) => {
  await lookUpCard(page, 'ajani')
  await confirmCard(page)
  await startWizard(page, 'Printing missing from Scryfall')

  const next = page.getByRole('button', { name: 'Next' })
  await expect(next).toBeDisabled()
  await page.getByRole('textbox').first().fill('zzzz')
  await page.getByRole('button', { name: /Verify/ }).click()
  await expect(next).toBeDisabled()

  await page.getByRole('textbox').first().fill('woe')
  await page.getByRole('button', { name: /Verify/ }).click()
  await expect(page.getByText(/Wilds of Eldraine/)).toBeVisible()
  await expect(next).toBeEnabled()
})
