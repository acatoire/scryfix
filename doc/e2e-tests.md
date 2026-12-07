# End-to-end tests

`scryfix/e2e/` — Playwright drives the **production build** of the app in a real browser (Chromium),
from the card lookup to the opened pull request. Nothing leaves the machine: GitHub and Scryfall are
replaced by fakes that live inside the tests. A run needs no token, and creates no fork, no commit
and no pull request.

```bash
cd scryfix
pnpm exec playwright install chromium   # once
pnpm run e2e                            # builds, serves the build, runs every scenario (~10 s)
pnpm run e2e:ui                         # same, in Playwright's UI: step through, see the page
pnpm exec playwright test multi-card    # one file
pnpm exec playwright show-trace test-results/<folder>/trace.zip   # replay a failure
```

CI runs them on every pull request (`e2e` job in `.github/workflows/test.yml`) and keeps the HTML
report as the `playwright-report` artifact.

## How nothing real is touched

`e2e/support/test.ts` extends Playwright's `test`. For every page it intercepts **every request that
does not go to the app itself**:

| Host | Answered by |
| --- | --- |
| `api.scryfall.com` | `fakeScryfall.ts` — a four-printing catalog and the endpoints `src/lib/scryfall.ts` calls |
| `*.scryfall.io` | a 1×1 PNG |
| `api.github.com`, `raw.githubusercontent.com` | `fakeGitHub.ts` — an in-memory GitHub |
| anything else | **aborted**, and the test fails at the end ("requests to hosts the tests do not fake") |

That last line is the guarantee: a request the fakes don't know cannot reach the network, and cannot
go unnoticed. The token typed into the app is a made-up string the fake recognises.

`FakeGitHub` is stateful: blobs, trees, commits, branches, pull requests, reactions and comments are
kept, and files of a pushed branch are served back from the fake `raw.githubusercontent.com`. So a
scenario can submit a report and then find it in the duplicate check, on the dashboard and in the
report view. Tests assert on that state (`github.commits`, `github.pullRequests`, `github.writes` —
every state-changing call, in order) rather than on what the UI says happened.

## Why the production build

The suite runs `pnpm run build` and `vite preview`, not the dev server, so the page carries its real
Content-Security-Policy. Any CSP violation fails the test. This is not theoretical: the first run
found that submitting was impossible on the deployed site — ajv compiled the report schema with
`new Function`, which `script-src 'self'` forbids — while every unit test passed, jsdom having no CSP
(see `ai/decisions.md`).

## Time

The anti-spam gates (one minute in the wizard, five minutes between two reports) are crossed with
Playwright's clock (`page.clock.install()` then `fastForward`), not by waiting. A scenario that submits
must install the clock **before** `page.goto`.

## Adding a scenario

- Import `test` and `expect` from `./support/test`, never from `@playwright/test` — otherwise the
  requests are not intercepted.
- Reuse the step helpers there (`lookUpCard`, `confirmCard`, `startWizard`, `fillMissingImageWizard`,
  `connectGitHub`, `letAMinutePass`, `submit`).
- Need a card, a set or an endpoint the fakes don't have? Add it to the fake; keep it as small as the
  real behaviour the app relies on.
- Pre-existing state: `github.seedPullRequest(...)`, `github.upstreamFiles`, `github.statsFiles`.

## What these tests do not cover

They prove the app's behaviour against *our model* of GitHub and Scryfall. They cannot tell that the
real APIs still answer the way the fakes do, that a real token has the right permissions, or that
the CI validator accepts the pull request. That is what [`manual-test-plan.md`](manual-test-plan.md)
is for — it stays the pre-release check against the real services. Device Flow sign-in is not
covered either (the build under test has no relay configured, so the token form is shown).

The photo page (`photo-capture.spec.ts`) runs against Chromium's fake camera — a test pattern,
granted without a prompt by the launch flags in `playwright.config.ts` — and, for cropping, against
a "photo" drawn in the page: a light quadrilateral on a dark background, whose detected corners and
straightened result are checked pixel-wise. That proves the page's flow, the maths, and that it all
works under the CSP; it says nothing about a real phone's resolution, rear-camera selection, the iOS
permission prompts, the spirit level, finger dragging, or how the detection fares on real cards and
tables. Those are section 2a of the manual test plan.
