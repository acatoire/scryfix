import { defineConfig, devices } from '@playwright/test'

// End-to-end tests (e2e/): the real app in a real browser, against fake GitHub and Scryfall APIs
// served from inside the test (e2e/support/) — nothing is ever sent to the real services, so a run
// creates no fork, no commit and no pull request. See doc/e2e-tests.md.
const PORT = 4173

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    // The production build under its real base path, so the page's own CSP is part of what is tested.
    baseURL: `http://localhost:${PORT}/scryfix/`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // A fake camera (Chromium's built-in test pattern) granted without a prompt, for the photo
        // page (e2e/photo-capture.spec.ts). No real device is ever opened.
        launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
      },
    },
  ],
  webServer: {
    // `--base`: vite.config.ts only sets the /scryfix/ base for `build`, and `preview` has to serve
    // the built files under the path they were built for.
    command: `pnpm run build && pnpm run preview --base /scryfix/ --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/scryfix/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
