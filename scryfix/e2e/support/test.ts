import { test as base, expect, type Page } from '@playwright/test'
import { FakeGitHub, TEST_TOKEN, USER } from './fakeGitHub'
import { fakeScryfall } from './fakeScryfall'

// A 1×1 PNG — a real image as far as the app's content sniffing is concerned.
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'access-control-expose-headers': 'Link, X-RateLimit-Remaining',
}

interface Fixtures {
  github: FakeGitHub
  // Requests the app tried to send anywhere but the fakes. Must stay empty: this is what guarantees
  // a test run can never reach the real GitHub or Scryfall.
  blocked: string[]
}

export const test = base.extend<Fixtures>({
  github: async ({}, use) => {
    await use(new FakeGitHub())
  },
  blocked: async ({}, use) => {
    await use([])
  },
  page: async ({ page, baseURL, github, blocked }, use) => {
    const appOrigin = new URL(baseURL!).origin
    const cspViolations: string[] = []
    page.on('pageerror', (error) => {
      if (/Content Security Policy/i.test(error.message)) cspViolations.push(error.message)
    })
    page.on('console', (message) => {
      if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
        cspViolations.push(message.text())
      }
    })

    await page.context().route(
      (url) => url.origin !== appOrigin,
      async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })

        if (url.hostname === 'api.scryfall.com') {
          const { status, body } = fakeScryfall(url)
          return route.fulfill({ status, headers: CORS, json: body })
        }
        if (url.hostname.endsWith('.scryfall.io')) {
          return route.fulfill({ status: 200, contentType: 'image/png', body: PNG })
        }
        if (url.hostname === 'api.github.com') {
          const { status, body } = github.api(
            request.method(),
            url,
            request.headers()['authorization'],
            request.postDataJSON(),
          )
          return route.fulfill({ status, headers: CORS, json: body })
        }
        if (url.hostname === 'raw.githubusercontent.com') {
          const file = github.raw(url)
          if (file.json !== undefined) return route.fulfill({ status: 200, headers: CORS, json: file.json })
          if (file.base64 !== undefined) {
            return route.fulfill({ status: 200, headers: CORS, body: Buffer.from(file.base64, 'base64') })
          }
          return route.fulfill({ status: 404, headers: CORS, body: '404: Not Found' })
        }

        blocked.push(`${request.method()} ${request.url()}`)
        return route.abort('blockedbyclient')
      },
    )

    await use(page)

    expect(blocked, 'requests to hosts the tests do not fake').toEqual([])
    expect(cspViolations, "violations of the page's own Content-Security-Policy").toEqual([])
  },
})

export { expect }

// ---- Steps a user takes, shared by the scenarios ----

export async function lookUpCard(page: Page, query: string) {
  await page.getByPlaceholder('Paste a Scryfall card URL, or search by name…').fill(query)
  await page.getByRole('button', { name: 'Look up' }).click()
}

export async function confirmCard(page: Page) {
  await page.getByRole('button', { name: 'Report an issue with this printing' }).click()
}

// From the duplicate check to the first step of the chosen wizard.
export async function startWizard(page: Page, wizardTitle = 'Missing image for a specific language') {
  await page.getByLabel('What kind of problem is it?').selectOption({ label: wizardTitle })
  await page.getByRole('button', { name: 'Start report' }).click()
}

export interface MissingImageAnswers {
  language?: string
  // false = tick "I don't have this yet" instead of uploading.
  fixImage?: boolean
  link?: string
  description?: string
}

// Walks the five steps of the "missing image for a language" wizard, up to the review screen.
export async function fillMissingImageWizard(
  page: Page,
  { language = 'French', fixImage = true, link, description }: MissingImageAnswers = {},
) {
  await page.getByLabel('Which language has a wrong or missing image?').selectOption({ label: language })
  await page.getByRole('button', { name: 'Next' }).click()

  if (fixImage) {
    await page.locator('input[type=file]').setInputFiles({ name: 'my scan.png', mimeType: 'image/png', buffer: PNG })
    await expect(page.getByText('my scan.png')).toBeVisible()
  } else {
    await page.getByLabel(/I don't have this yet/).check()
  }
  await page.getByRole('button', { name: 'Next' }).click()

  await page.getByRole('button', { name: 'Next' }).click() // evidence: optional, left empty

  if (link) {
    await page.getByPlaceholder('https://…').fill(link)
    await page.getByPlaceholder('https://…').press('Enter')
    await expect(page.getByRole('link', { name: link })).toBeVisible()
  }
  await page.getByRole('button', { name: 'Next' }).click()

  if (description !== undefined) await page.getByLabel(/Anything else to add/).fill(description)
  await page.getByRole('button', { name: 'Review' }).click()
  await expect(page.getByRole('heading', { name: /^Review:/ })).toBeVisible()
}

export async function enterToken(page: Page, token = TEST_TOKEN) {
  await page.getByLabel('GitHub personal access token').fill(token)
  await page.getByRole('button', { name: 'Connect GitHub' }).click()
}

export async function connectGitHub(page: Page) {
  await enterToken(page)
  await expect(page.getByText(`Connected as ${USER}`)).toBeVisible()
}

// The anti-spam gate wants the wizard open for a minute; the page's clock is moved, nobody waits.
export async function letAMinutePass(page: Page) {
  await page.clock.fastForward('01:05')
}

export async function submit(page: Page) {
  await page.getByRole('button', { name: 'Submit as GitHub PR' }).click()
}

export function decodeJson(base64: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(base64, 'base64').toString('utf8')) as Record<string, unknown>
}
