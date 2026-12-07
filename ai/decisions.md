# Decisions & gotchas log

Chronological, most-recent first. Each entry: what was decided/found, why, and where it's implemented.

## Duplicate check reads the snapshot index; unlisted folder key is normalized

`findOpenReports()` first searched PR text (`{set} {number}`) and then listed the files of up to 10
hits: 11 anonymous requests per lookup, and it could not find `_unlisted` reports at all — their
title names the sibling card, not the missing set. It now filters the open-reports index (`stats`
branch, free) by report folder, plus one `listFiles` per PR opened since the snapshot — the same
split as the dashboard. Open and merged lookups are independent (`combine()`), so a rate-limited one
doesn't hide the other. `unlistedKey()` normalizes the hand-typed collector number (`#0287/350` →
`287`) so one printing maps to one folder. Left as the owner designed it: `wrong_image_language`
still *requires* a fix file (the registry test and plan §6 say so), although a pure mislabel has
none — such reports can only be sent as "incomplete". Known limit: with an empty collector number,
all unknown-number printings of one name/set/language share a folder.

## Anti-spam delay: PR list + local record, not the Search API

The "5 minutes between two reports" gate first asked the Search API for the account's latest PR.
Search is eventually consistent: the PR opened a minute ago — the only one that matters here — is
often not indexed yet, so the gate let the second report through. It now takes the later of two
dates: what this browser recorded on a successful submit (`localStorage`, per account) and the newest
report PR in `pulls.list` (signed in, `state: all`, 100 most recent), which is read-after-write
consistent. Only PRs titled `[…` count, so a maintainer's code PR doesn't block their next report.
The wait is clamped to the interval because the browser clock and GitHub's are compared. Still a
soft gate: clearing storage *and* a failed lookup lets a report through, by design.

## Snapshot data lives on the `stats` branch

`stats-snapshot.yml` used to commit `stats/history.json` to `main` every day, so four commits out of
five on `main` were `chore: append stats snapshot …`. The two data files (`history.json`,
`open-reports.json`, at the branch root) now live on an orphan `stats` branch: the workflow still runs
from `main` and measures the `main` checkout, but checks `stats` out into `stats-branch/` and pushes
there. The app reads them from `raw.githubusercontent.com/…/stats/…` (`STATS_BRANCH` in
`githubRead.ts`). Older entries below that say `stats/history.json` on `main` describe the layout
before this. Don't merge `stats` into anything, and don't delete it — the dashboard's history is only
there.

## The PAT stand-in needs a *classic* token (`public_repo`)

Per GitHub's docs (checked 2026-12-05), only classic personal access tokens have write access to
public repositories the user doesn't own and isn't a member of; a fine-grained token is scoped to
repositories of its resource owner. An outside contributor therefore can't open a report PR with a
fine-grained token — it only ever worked for the repo owner. `GitHubConnect`'s hint says so. The
stored token is also verified on mount (the username lives in React state and was lost on reload,
which made keeping the token in sessionStorage pointless), and `WizardSummary` has a Disconnect
button that clears it. All of this goes away with Device Flow (PR #10 rewrites `GitHubConnect`).

## Scryfall `cn:` must be quoted; error pages aren't JSON

Checked against the live API (2026-12-05): `set:10e cn:2★` matches **nothing**, `set:10e cn:"2★"`
matches the card, and `cn:"2"` is an exact match where the unquoted `cn:2` also returned `2★`.
`getCardLanguages()` therefore always quotes the collector number. Separately, a 429 or 5xx from
Scryfall's edge is HTML, not the documented JSON error object, so `scryfallFetchUrl()` can't call
`response.json()` blindly: it now reports those by HTTP status, and retries a 429 exactly once after
`Retry-After` (when readable — it isn't CORS-safelisted — and at most 5 s; a longer one means a
lock-out that retrying would only extend).

## Dashboard: report paths come from a daily index, the live API is only for what's new

`/stats` is anonymous, and anonymous `api.github.com` is 60 requests an hour per IP. Listing PRs is one
request, but finding each PR's `report.json` was one `pulls.listFiles` per open PR — 10 open PRs meant
5 page loads an hour. `stats-snapshot.yml` now also writes `open-reports.json` (every open PR,
its head, and its report path or `null` for a code PR), fetched from `raw.githubusercontent.com`,
which that quota doesn't cover. `StatsDashboard.loadRows()` still asks the API for the live PR list
(one request, so a report opened a minute ago shows up) and takes the path from the index when the
entry matches on number **and** head; only PRs opened since the last snapshot cost a `listFiles`.
When the live list fails and an index exists, the index is the list, with a notice giving its date.
Rejected: refreshing the index on `pull_request` events — a fork PR's token can't push to `main`, and
`pull_request_target` isn't worth it for freshness the live list already gives. The index is built
with `gh pr list --json … | jq`; titles and file names are contributor-controlled, so they must stay
inside jq and never be interpolated into the shell.

## A report is one commit, built before its branch exists

`submitReport()` used the Contents API (`createOrUpdateFileContents`), which makes one commit per
file: a report with three images was four commits with the same message, and a failure midway left a
half-filled branch on the contributor's fork. It now goes through the git data API — one blob per
file, one tree on top of the base commit's tree, one commit — and only then points the branch at that
commit (`createRef`, or a forced `updateRef` when a previous attempt already created the branch). So
the branch either doesn't exist or holds the complete report, and a retry never has to clean anything
up. This replaces the "reset the branch to the base sha" step described in the retry entry below; the
422 handling is still there, it just moves the branch onto the new commit instead. Blobs are created
one at a time on purpose: GitHub's secondary rate limit penalises concurrent content-creating calls.
No new token permission is involved: whatever could write through the Contents API can write
blobs, trees, commits and refs.

## Uploads are judged by their content, not their name — and named after it

`AttachmentsStep` runs every picked file through `inspectAttachmentFile()`
(`src/report/attachmentRules.ts`) before accepting it: 10 MB cap, and the first bytes must be a PNG,
JPEG, GIF, WebP or AVIF signature. `File.type` is useless for this — the browser derives it from the
extension — and `accept="image/*"` is only a picker hint. The sniffed format is stored on the
attachment (`AttachmentValue.format`) and `buildReport()` names the committed file from it
(`FORMAT_EXTENSIONS`: always lower-case, `.jpg` for every JPEG), so a camera's `IMG_1234.JPG` or a
JPEG saved as `.png` can't produce a path the report-PR CI check rejects or that the case-sensitive
image globs in `stats-snapshot.yml` miss. HEIC and SVG are refused on purpose (no universal browser
rendering / scriptable). The same limits exist in the CI validator — change both together.
Test gotcha: `new File(['data'], 'x.png')` is no longer a valid upload; use `pngFile()`/`jpegFile()`
from `src/test-utils/imageFixtures.ts`, and `waitFor` the result — the check is async.

## Report-PR CI: validator runs from the base branch, PR tree is data only

`.github/workflows/validate-reports.yml` checks out the PR into `pr/` and the base sha into `base/`,
then runs `base/scryfix/scripts/validateReportPr.ts --root pr` — the PR's files are only ever read.
Chosen over `pull_request_target` (which would also pin the workflow file itself to the base branch)
because that event hands a write-capable token to a job handling untrusted content; the remaining
gap — a PR editing the workflow file to neuter its own check — is left to review, see
`doc/report-pr-validation.md`. No `paths:` filter on purpose: a path-filtered workflow never reports
on code PRs, which blocks them forever once the check is made required; it exits early instead.
The script is plain `.ts` run by Node's type-stripping (no build step), hence `.ts` import
extensions and `import { Ajv2020 } from 'ajv/dist/2020.js'` — the default import type-checks as
non-constructable under `module: nodenext`. Rules are pure (`scripts/reportPr/checkReportPr.ts`) and
tested with an in-memory tree; `scripts/` sits outside `src/`, so it doesn't count toward coverage.

## Anything read off a PR branch is untrusted — validate before rendering

`StatsDashboard` and `ReportView` fetch `report.json` straight from a contributor's branch (or, for
`ReportView`, from whatever owner/repo/branch/path the link names), so it can be arbitrary JSON. Both
now run it through `validateReport()` first: rendering `report.card.name` on a file with no `card`
threw during render, and with no error boundary that blanked the whole page — one malformed PR broke
`/stats` for every visitor. An invalid report shows as "❓ unreadable" in the dashboard, not as ready.
Related: the app's code and its reports share one repo, so the open-PR list also contains ordinary
code PRs — `loadRow()` drops any PR with no `reports/**.json` in its changed files instead of listing
it as a ready report. And a fork isn't always named like upstream (`scryfix-1` when the name is
taken) — use `OpenPullRequest.headRepo`, never `UPSTREAM_REPO.repo`, for anything on the head side.

## Report branch is named after the report id — retries must reset it, not recreate it

`submitReport()` names the branch `{report_id}`, and `WizardSummary` keeps one id for the life of the
review screen, so a retry after a mid-way failure (branch created, a file upload or the PR call
failed) hit 422 "Reference already exists" forever. `createBranch()` now catches that 422 and
force-resets the branch to the base sha (`git.updateRef`, `force: true`) so every file is committed
again from scratch. Safe because the id is a fresh random UUID: nothing else can own that branch.

## `defaults.run.working-directory` doesn't apply to `uses:` action steps

`test.yml`/`deploy.yml` set `defaults.run.working-directory: scryfix` so every `run:` step's shell
starts there — but that default is a `run:` step property, not a job-wide cwd, so `uses: pnpm/action-setup@v6`
still looked for `package.json` at `$GITHUB_WORKSPACE` (the repo root), didn't find its `packageManager`
field, and failed with "No pnpm version is specified." Fixed by passing the action's own
`package_json_file: scryfix/package.json` input rather than relying on the working-directory default.
General lesson: any `uses:` step that reads repo files needs its own explicit path input — it won't
inherit `defaults.run.working-directory` the way `run:` steps do.

## Reports repo is `acatoire/scryfix` itself, not a separate `scryfix-reports` repo

`doc/project-plan.md` §2/§4.5 describe a dedicated data repo (`github.com/<org>/scryfix-reports`),
and `UPSTREAM_REPO` in `src/lib/github.ts` was initially pointed at a separate `acatoire/scryfix-reports`
per that doc — but that repo doesn't exist, and the user corrected this: the real target is the app's
own repo, `acatoire/scryfix`, with reports living under a `/reports` folder inside it rather than a
second repo. `UPSTREAM_REPO` now points there. (`doc/project-plan.md` §2/§4.5 were brought in line
in the #20 cleanup.)

## GitHub write client (`src/lib/github.ts`) — fork-then-clone is async, retry the ref fetch

`POST /repos/{owner}/{repo}/forks` returns 202 immediately for a genuinely new fork, but GitHub
clones the repo into it in the background — a `git/refs` call against the fork right after can
404 for a second or two. An already-forked repo returns 200 and is ready instantly, so most calls
never hit this. `getDefaultBranchSha()` wraps the `git.getRef` call in a small `withRetry()`
(5 attempts, 1s apart) rather than special-casing "is this fork new" — cheaper than tracking fork
state, and harmless when the fork was already ready.

Also: browser `btoa` only handles Latin1, but card names routinely contain non-ASCII (e.g. "Ange de
miséricorde" from the Scryfall gotchas below) and images are binary. Both `report.json` and image
files go through the same `uint8ArrayToBase64()` (UTF-8 encode text first via `TextEncoder`, then
chunk through `String.fromCharCode`/`btoa`) rather than a naive `btoa(JSON.stringify(...))`, which
would throw on the first accented character.

Auth is a `GitHubAuth` interface (`src/lib/githubAuth.ts`) with one implementation today — a
sessionStorage-backed PAT stand-in (Phase 2 item 1) — so the OAuth Device Flow client planned later
can be swapped in as a second implementation without touching `github.ts`.

## Verifying mobile layout: msedge's `--screenshot` CLI flag ignores `--window-size` for layout

There's no headless-browser *tool* wired into this environment (still true — see the CI/Node entry
below), but the system has Microsoft Edge installed
(`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`), and `puppeteer-core` (no Chromium
download, just drives that existing binary) can be `npm install --no-save`'d on demand for exactly this
kind of check — real `page.setViewport()` + `getBoundingClientRect()`, not a screenshot guess.
**Don't trust `msedge --headless=new --window-size=W,H --screenshot=out.png`** for viewport-dependent
layout checks — it renders at some other (wider) default layout viewport and then crops/scales the
output image to `W×H`, so narrow-viewport content reads as "cut off" in the PNG even when the real
computed layout has zero overflow at that width. This produced a false positive while chasing the
mobile-overflow bug below — the fix looked like it did nothing across several iterations, until
switching to `puppeteer-core`'s `page.setViewport()` + `element.getBoundingClientRect()` (authoritative,
same as a real device) showed `document.body.scrollWidth === viewportWidth` (no overflow) all along
for one of the two real bugs. Always drive the actual app flow (type into the real input, click the
real button, wait for the real Scryfall response) rather than a static screenshot of the idle page —
the reported issue may only be reachable after a real interaction.

## Two distinct mobile-overflow bugs, both from flexbox's automatic-minimum-size trap

"Some parts are out of the screen on phone" traced to two separate instances of the same root cause:
a flex item that is *itself* a flex/grid container (or a plain text `<input>`) has an automatic
minimum width based on its own content unless something opts it out with `min-width: 0`. That minimum
can be wider than the viewport and will propagate up through nested flex containers, overflowing the
page — CSS `max-width`/`overflow-x: hidden` on an ancestor doesn't fix this, it just clips the symptom
(and clipping without fixing turns "scrollable" into "silently truncated," which is worse for users).
1. `CardPreview.css` — `.card-preview` laid out the 223px-wide card image and the info column
   side-by-side with `flex-wrap: nowrap` (implicit) and the image pinned `flex: 0 0 auto` (refuses to
   shrink). Fixed by adding `flex-wrap: wrap` to `.card-preview` (image and info column stack instead
   of forcing width) and `flex: 1 1 260px; min-width: 0` on `.card-preview-info`. The "Set
   Switch"/"Language Switch" row (`.card-preview-selects`) got the same treatment — still one line
   whenever there's room, wraps instead of overflowing when there isn't.
2. `CardLookup.css` — the search `<input>` has a browser-default intrinsic minimum width
   (~170–200px) that flexbox won't shrink below without an explicit `min-width: 0`. This was the one
   actually visible on the plain home page (no card looked up yet) — the search button was pushed off
   the right edge. Fixed with `min-width: 0` on `.card-lookup`, `.card-lookup form`, and the `input`
   itself.

As a general defensive measure (not the fix for either bug above, but cheap insurance against the same
class of issue elsewhere): `src/index.css` now has a universal `box-sizing: border-box` reset and
`overflow-x: hidden` on `html`/`body`. Also fixed in `WizardEngine.css`: the attachment/URL-list row's
`text-overflow: ellipsis` truncation silently didn't work without `min-width: 0` on the flex item —
a long filename or pasted URL would force the row wider instead of truncating.

## Component test setup: jsdom + Testing Library, and its jsdom gaps

Added to hit an 80%+ coverage target (`vite.config.ts` → `test.environment: 'jsdom'`,
`test.setupFiles: ['./src/setupTests.ts']`) after `coverage.all: true` (see below) exposed that every
React component had 0% coverage. Two jsdom gaps hit immediately, both worked around in
`src/setupTests.ts`:
- `URL.createObjectURL`/`revokeObjectURL` aren't implemented in jsdom — stubbed globally, since
  `AttachmentsStep`, `downloadReportZip.ts`, and `WizardSummary`'s thumbnail previews all call them
  directly.
- An `<img alt="">` (decorative, e.g. `ImageLightbox`'s big image) has computed role `presentation`,
  not `img` — `getByRole('img', {...})` won't find it. Query `getByRole('presentation')` instead, and
  watch for a *different* element on the page coincidentally sharing the same accessible name (a small
  thumbnail with non-empty `alt` matching the lightbox's `alt=""` image's context) silently matching
  the wrong element — this exact mistake passed one assertion for the wrong reason in
  `WizardSummary.test.tsx` before being caught by the *next* assertion failing.
- A component that imports `src/lib/scryfall.ts` should mock the whole module
  (`vi.mock('../lib/scryfall', async (importOriginal) => ({ ...await importOriginal(), fn: vi.fn() }))`)
  rather than hit the real network — `importOriginal` keeps `ScryfallApiError` real so `instanceof`
  checks in the component under test still work. See `CardLookup.test.tsx`.
- `vi.mocked(fn)` call history persists across tests in the same file unless cleared — a
  `vi.clearAllMocks()` in `beforeEach` is required, not optional, once more than one test calls the
  same mocked function with `toHaveBeenCalledWith`/`.not.toHaveBeenCalled()`.

## Coverage jumped from 35% to 98% by adding component tests, not by changing what counts

`coverage.all: true` (see below) already made the % honest by counting untested files; going from ~35%
to 80%+ meant actually writing tests for `App.tsx`, `CardLookup.tsx`, `CardPreview.tsx`,
`CardSearchResults.tsx`, `WizardEngine.tsx`, `WizardSummary.tsx`, `ImageLightbox.tsx`, all four
`wizard/steps/*.tsx`, and `downloadReportZip.ts` — the entire previously-untested React layer. Landed at
~98% lines. If coverage drops noticeably below 80% again, the fix is a real test for whatever regressed,
not loosening `coverage.all`/`include` to make the number look better.

## Coverage/last-deploy badges are static JSON served from the Pages deploy itself

Both badges use shields.io's "endpoint badge" (`img.shields.io/endpoint?url=...`), fed by a small JSON
file (`{schemaVersion, label, message, color}`) written by `.github/workflows/deploy.yml` into
`dist/badges/*.json` right after `npm run build`, so it gets uploaded and served alongside the app at
`https://acatoire.github.io/scryfix/badges/*.json`. Chosen over a separate badge-hosting branch or a
third-party coverage service because the Pages deploy already exists — no new infra, no new
permissions. Tradeoff: since `deploy.yml` only runs on push to `main` and only writes the badge files
on a *successful* build (tests gate the build step), both badges freeze at their last-good value if a
push to main starts failing — they will NOT flip to a failing/red state on their own. The separate
"Tests" badge (`test.yml`, runs on every push/PR, its own native GitHub Actions status badge) is what
actually reacts to failures live; the JSON-endpoint badges are informational snapshots, not health
indicators. Coverage % is measured across the whole `src/**/*.{ts,tsx}` tree
(`vite.config.ts` → `test.coverage.all: true`), not just files a test happens to import — without that,
v8's default behavior only instruments imported files, which made pure-logic-only coverage read ~99%
while the untested React components (most of the app) were invisible to the number entirely.

## GitHub Action / Node versions must be verified live, not recalled from training data

Trained knowledge of "latest" GitHub Action major versions and Node.js LTS status goes stale fast and
was already wrong more than once in this repo (e.g. assuming `actions/checkout@v4`,
`actions/configure-pages@v5`, `actions/upload-pages-artifact@v3/v4`, `actions/deploy-pages@v4` when v7,
v6, v5, and v5 respectively were already current). Verified live on 2026-08-07 via each repo's
`/releases/latest` redirect (most reliable — reports the resolved tag directly, unlike search-engine
summaries which sometimes hallucinate dates/version numbers): `actions/checkout@v7`,
`actions/setup-node@v7`, `actions/configure-pages@v6`, `actions/upload-pages-artifact@v5`,
`actions/deploy-pages@v5`. Node: nodejs.org listed v24 (Krypton) as Active LTS and v20 (Iron) as EOL;
v26 was the "Current" line, not yet LTS until Oct 2026. User explicitly chose Node 26 anyway (used in
both workflows) — a conscious pre-LTS tradeoff, not an oversight. Before touching CI config again,
re-verify current versions the same way rather than trusting what's written here or in training data —
this note records *why* 26 was picked, not that it will still be current.

## The app dir is `scryfix/`, not a nested `scryfix/scryfix/` — verify path claims against the tree

A wrong `cd scryfix/scryfix` belief got repeated into `CLAUDE.md`, `doc/developer-guide.md`, and
`.github/workflows/deploy.yml` (`working-directory`, `cache-dependency-path`, artifact `path`). It went
unnoticed locally because shell commands used a `cd .../scryfix/scryfix 2>/dev/null || cd scryfix`
fallback that silently landed in the correct single-level `scryfix/` dir every time — so local
build/lint/test all "worked" despite the wrong mental model. The workflow YAML has no such fallback, so
it broke in CI with `Error: Some specified paths were not resolved, unable to cache dependencies.`
Lesson: a path claim repeated across docs isn't evidence it's correct if every command that used it had
a silent fallback — run `find`/`ls` from a known-clean cwd to verify the real tree before trusting it,
especially before writing something (like CI config) that has no fallback to mask the mistake.

## Report "incomplete" / "missing" fields are an extension beyond the written schema

`doc/project-plan.md` §6 doesn't mention these two fields — they were added ad hoc (phase-1 deliverable
3.1) to support submitting a report without its required fix-file, flagged for the community to
complete later. `src/report/types.ts`/`buildReport.ts` implement them; the plan doc's schema example
hasn't been updated to match. If you formalize the schema doc later, fold these in rather than treating
`buildReport.ts` as the sole source of truth.

## jszip is dynamically imported, not top-level

`src/report/downloadReportZip.ts` does `await import('jszip')` inside the function instead of a
top-level import. It's ~28KB gzipped and only needed if the user actually clicks "Download report" —
top-level import put it in the main bundle for every visitor. Keep new heavy, rarely-used deps
(zip/PDF/crypto libs, etc.) lazy the same way unless there's a reason they're needed on first paint.

## No headless-browser tool in this dev environment

Neither `chromium-cli` nor Playwright/`_electron` is available here. UI changes are verified via
`npm run lint` / `npm run build` (tsc) / `npm test`, plus live smoke tests against the real Scryfall API
via a one-off Node `fetch` script (see below) — not an actual rendered click-through. Say so explicitly
when reporting UI work as done; don't imply a browser was driven when it wasn't. If this ever gets
fixed (Playwright installed, etc.), it's worth running `/run-skill-generator` to capture the setup as a
project skill.

## Scryfall requires a real User-Agent — breaks naive Node testing, not the app itself

Node's built-in `fetch` sends a generic library User-Agent, and Scryfall hard-rejects that with a 400
`generic_user_agent` error — regardless of endpoint. Real browsers always send a full UA string, so the
deployed app is unaffected. When smoke-testing the API from a Node script/CI, spoof a UA:
`headers: { 'User-Agent': 'Mozilla/5.0 ... some-identifier/0.1' }`.

## Scryfall's canonical card URL omits the language segment for English

`/card/{set}/{number}/{slug}` (no lang segment) for English printings, but
`/card/{set}/{number}/{lang}/{slug}` for every other language. A URL parser that assumes a fixed
lang-then-slug shape and detects "is this a lang code?" purely by pattern (e.g. "2-3 lowercase letters")
will misparse or outright reject English URLs whose slug happens to be short (e.g. a card named "Fog" →
slug `fog`, which is shape-identical to a lang code). Fix: validate the segment against the *real*
Scryfall language list (`src/data/scryfallLanguages.ts`), not its shape. Implemented in
`parseScryfallUrl()` in `src/lib/scryfall.ts`; regression tests in `scryfall.test.ts` cover both the
missing-lang-segment case and the short-slug-that-looks-like-a-lang-code case.

## Scryfall's `cn:` (collector number) search filter matches loosely

`set:10e cn:2` also returns the foil `2★` variant, not just the exact `2`. Any code that fetches "all
languages of this exact printing" via search must filter the response to an exact
`collector_number === requested` match afterward — otherwise the wrong printing's language can end up
selected. See `getCardLanguages()` in `src/lib/scryfall.ts`.

## Scryfall's default search only matches English text

A free-text search for a foreign printed name (e.g. "Ange de miséricorde") 404s with no results unless
the query includes `lang:any` (or a specific `lang:xx`). `searchCards()` in `src/lib/scryfall.ts`
appends `lang:any` automatically unless the caller already specified a `lang:` qualifier.

## Scryfall's default search collapses to one printing per card name

`unique=cards` (the default `/cards/search` mode) returns only one printing per distinct card, so a
name search for a card with many reprints (e.g. "Angel of Mercy") returns just one set/printing. To
list every set version, fetch the resolved card's own `prints_search_uri` separately
(`getCardPrints()` in `src/lib/scryfall.ts`) rather than trying to get everything from one search call.

## Scryfall hard rate limits

`/cards/search`, `/cards/named`, `/cards/random`, `/cards/collection` — 2/sec (500ms). Everything else
— 10/sec (100ms). Enforced client-side via a per-bucket throttle queue in `src/lib/scryfall.ts`; route
any new Scryfall endpoint through that module (`scryfallFetch`/`scryfallFetchUrl`) rather than calling
`fetch` directly, so new calls inherit the throttling automatically.

## Multi-card reports go out as one PR touching several report folders

Phase 3 item 8. Chosen over "one PR per card" because reviewers see one issue as one PR. `submitReports()`
in `src/lib/github.ts` commits every queued report into a single branch (named after the first report's
id) and opens one PR; each card keeps its own `reports/{set}/{number}/` folder, so the one-issue-per-folder
layout and the report schema are unchanged. `ReportHome` queues finished cards (`BatchEntry`) and
pre-fills the next card's wizard with the shared description/links. Trade-off: a batch is all-or-nothing
in review, and "Download report (.zip)" only bundles the current card.

What follows from "one PR, several report files" (fixed while updating PR #9 — keep them in mind):

- All cards go into **one commit** (`createReportCommit()` takes every file of the batch), so a failure
  midway never leaves a PR with half its cards.
- Nothing may assume a PR has a single `report.json`: `findReportJsonPaths()` returns them all, and the
  snapshot index carries `report_paths` (array) next to the older `report_path` (first one, kept so an
  index written before the change still reads). The duplicate check matches **any** of them — otherwise
  cards 2..n of a batch are invisible to it. The dashboard shows the first card plus "+ N more cards".
- Every card goes through `DuplicateCheck`, the later ones with the wizard locked (`lockedWizardId`):
  the wizard is shared by the batch, the known reports are per card.
- A PR body over 65536 characters is rejected by GitHub; `buildBatchPrBody()` falls back to one line
  per report past 60000.

## Unlisted printings: the looked-up card is a sibling printing

`unlisted_printing` reports a printing Scryfall doesn't have, so there is nothing to look up. The user
looks up another printing of the same card; the wizard asks for the missing set code (verified against
`/sets/{code}`), optional collector number and language. `buildReport` derives the
`reports/_unlisted/{set}/{key}` folder key with a small synchronous FNV-1a hash (`unlistedKey`) so it
stays pure and the same printing always lands in the same folder — which is what makes the duplicate
check for `_unlisted` meaningful.

## Mythic Tools search link; multi-database compare was cancelled

`MythicToolCheck` (phase 3 item 6) links to `https://mythic.tools/cards/search?q={card name}`. The site is
**mythic.tools** — the plan's "mythic.tool" is not a domain at all (there is no `.tool` TLD), and the first
version of the link pointed there. Checked on 2026-12-05: `/cards/search` is in the site's sitemap and the
page served for `?q=Cold-Eyed+Selkie` carries the query in its title. Phase 3 item 9 (extend
the checkbox into a multi-database compare tool, e.g. Gatherer/Cardmarket) was cancelled: keep the single
Mythic Tools checkbox, no database registry.

## Device Flow needs a deployed relay; the PAT form stays as fallback

`src/lib/deviceFlow.ts` + `relay/worker.js` implement §4.1, but the relay must be deployed by hand and
`VITE_CORS_RELAY_URL` set at build time (see `relay/README.md`). Until it is, `GitHubConnect` shows the dev
PAT form, so nothing breaks in an unconfigured build. The relay origin is added to the production CSP
`connect-src` in `vite.config.ts` only when configured — read with `loadEnv`, the same source as
`import.meta.env`, so a value in a `.env` file can't be used by the app yet missing from the CSP.

Rules the relay and its client follow (set while updating PR #10):

- **The relay is not a proxy.** It rebuilds the request: client id (`GITHUB_CLIENT_ID` in
  `wrangler.toml`), scope and grant type are fixed server-side, and only the device code comes from the
  caller. The first version forwarded the caller's body as-is, so anyone could run *any* OAuth app's
  device flow, or any other grant, through our Worker — the `Origin` check only restrains browsers. This
  is also why the site no longer has a `VITE_GITHUB_CLIENT_ID`.
- **Nothing from the response is trusted for navigation or pacing**: the link shown to the user is the
  constant `https://github.com/login/device`, the polling interval is clamped to 5–60 s and the lifetime
  to 15 min.
- **Polling always ends**: `DeviceFlowConnect` aborts it on Cancel and on unmount (it used to keep
  calling the relay for up to 15 minutes after the user left the screen). One dropped request or 5xx does
  not end the sign-in — five in a row do.
- Session restore (`useRestoredSession`) is shared by the PAT form and the Device Flow form.
- The Worker limits itself: 30 forwarded calls a minute per IP address, through Cloudflare's
  rate-limiting binding (`[[ratelimits]]` in `relay/wrangler.toml`). In the Worker rather than as a
  dashboard rule because the relay is served from `workers.dev`, which is not a zone a dashboard rule
  can be attached to with any certainty, and because a rule set by hand is a step someone forgets.
  The binding is optional in the code (absent in tests), and a 429 is retried by the app.
- The relay address reaches the site's build through the repository variable `CORS_RELAY_URL`
  (`deploy.yml` → `VITE_CORS_RELAY_URL`), not a committed file: unset, the site keeps the PAT form.
- Deployed 2026-12-07 on a free Cloudflare account, which accepts the rate-limiting binding. Checked
  against the live relay: 403 without the site's `Origin`, 404 on any other path, a device code for
  Scryfix's own app whatever body is sent, and the live site shows a code with no CSP violation.
  The limit is loose in practice — 120 calls in a few seconds got 15 refusals, and an earlier 80 got
  none: it slows a flood down, it does not hold anyone to exactly 30 a minute.
- The sign-in form states what the access covers (password never seen, kept in the tab only, public
  repositories only, how to withdraw it). Those sentences describe the code — sessionStorage in
  `githubAuth.ts`, the `public_repo` scope pinned by the relay, a relay that forwards without storing —
  so a change to any of the three must change the text. It deliberately does not say "we cannot
  access anything": the token does pass through the relay, and `public_repo` allows writing to the
  user's public repositories; the honest claim is that nothing keeps it.
- A sign-in carried to the end on the live site was confirmed by the owner on 2026-12-07.

## "+1" on reports only covers open PRs

Merged reports have no tracking issue yet (still TBD in project-plan §8), so `confirmOpenReport()` only
handles open PRs (👍 reaction + optional comment).

The token is only known to be good once GitHub accepts a call: `DuplicateCheck` treats "a token is stored"
as signed in, so a 401 from `confirmOpenReport()` clears the stored token and brings `GitHubConnect` back
(otherwise a revoked or expired token fails forever with no way to enter another). The reaction is
idempotent on GitHub's side, the comment is not — hence the in-flight guard on "Send confirmation".

## The report schema is compiled at build time — ajv cannot run under the production CSP

`validateReport()` used to do `new Ajv2020().compile(schema)` in the browser. ajv generates its
validator with `new Function`, and the production CSP is `script-src 'self'` with no `'unsafe-eval'`. On
the deployed site this threw on every call: "Submit as GitHub PR" stayed on "Submitting…" forever, and
the dashboard/report view showed every report as unreadable. Nothing caught it for the whole of phase 2
and 3 — unit tests run in jsdom (no CSP) and the dev server has no CSP meta tag. The Playwright suite
found it on its first run, because it tests the production build (`doc/e2e-tests.md`).

Fix: the `report-schema-validator` plugin in `vite.config.ts` compiles the schema with ajv's standalone
mode into the module `virtual:report-validator`; no ajv code generation happens at runtime (and the lazy
chunk went from ~37 KB to ~4 KB gzip). Do **not** "fix" a future eval error by adding `'unsafe-eval'` to
the CSP. The CI validator (`scripts/validateReportPr.ts`) still uses ajv directly — it runs in Node.

Rule of thumb that follows: anything that only breaks under the CSP (eval, inline script/style, a new
origin) is invisible to vitest. If a change could touch that, run `pnpm run e2e`.

## Photo page: what "highest resolution" can and cannot mean in a browser

`src/camera/` — "Take a photo" on the wizard's image steps opens a full-screen page (tips, live view
with a card outline and a spirit level, review).

- **Two capture paths, on purpose.** A `getUserMedia` video is the camera's preview stream, not its
  sensor. Chrome on Android has `ImageCapture.takePhoto()`, which returns a real still — it is asked
  for the largest size `getPhotoCapabilities()` lists. Safari on iOS and Firefox have no
  `ImageCapture`: the photo is a frame of the video, so the video is requested with oversized
  `ideal` dimensions to get the largest mode the device has. On an iPhone that is far below what the
  Camera app shoots — hence the second button, "Use my camera app instead"
  (`<input capture="environment">`), which hands over a full-resolution file but cannot show our
  outline or level. Do not remove it as redundant.
- **An oversized photo is shrunk, not refused** (`fitUnderLimit`): the 10 MB limit of
  `attachmentRules.ts` applies to photos too, and rejecting a photo after the user framed and shot it
  would be absurd. The photo then goes through `inspectAttachmentFile` like any upload.
- **The level informs, it does not gate.** `deviceorientation` is absent on desktops, needs a
  permission prompt on iOS (asked from the "Open the camera" tap — it is refused outside one), and
  some users will prop the card at an angle on purpose. `beta`/`gamma` are 0 for a phone lying flat,
  which is the pose for shooting a card on a table; tolerance 3°.
- **An overlay, not a route**: the wizard's answers live in React state, a navigation would drop them.
- **The on-screen outline is a target, not the crop.** Cropping happens afterwards, on the photo
  itself, from four corners the user can see and move (`CropEditor.tsx`) — never silently from where
  the outline happened to be on screen.
- **Card detection is a proposal, and home-made on purpose** (`detectCard.ts`): background colour
  from the photo's edges → largest blob that differs from it → its extreme points along the two
  diagonals. No OpenCV: it is several megabytes of WebAssembly, which the CSP would need
  `'wasm-unsafe-eval'` for, to do something the tips already set up for (plain contrasting surface).
  It gives up (centred card-shaped default) rather than guess when the blob is too small, too large
  or does not fill its own corners. Known blind spots: a card whose border is the colour of the
  table, a busy background, a card rotated near 45° (the diagonal trick then picks edge midpoints).
- **Arrows and a loupe, because a fingertip hides what it points at.** A corner can be dragged, but
  the precise way is: pick the corner, watch its 4× magnified view, press the arrows (0.2% of the
  photo per press, repeating while held). Corner moves are computed from the previous state, not the
  rendered one — a held arrow fires faster than React renders, and steps were being lost.
- **Straightening is a perspective transform in plain JS** (`geometry.ts`: 8-equation homography,
  inverse mapping, bilinear). The output is as large as the selection's longest sides, and snapped
  to 63:88 when within 12% of it — that snap is what undoes foreshortening; anything else (a detail
  of a card, a non-card object) keeps its measured shape. It works on at most 4096 px on the long
  side: iOS caps canvases near 16 MP and two copies of the pixels are in memory. So a 50 MP still is
  reduced *when cropped* (not when kept whole) — still over 1000 dpi for a card filling the frame.
- **Cropping is offered, not imposed**: "Keep the whole photo" is always there, and a photo from the
  phone's camera app goes through the same editor.
- **CSP**: nothing to add. A `MediaStream` on `video.srcObject` is not a fetch, the review image is a
  `blob:` URL already allowed by `img-src`, and the bubble is moved through the CSSOM (React `style`),
  which `style-src 'self'` does not block. The e2e scenario runs under the production CSP.
- Not verified: anything on a real phone (see manual test plan 2a) — resolution actually obtained,
  the iOS prompts, the level's feel, how well the detection does on real cards and tables, dragging
  with a finger, and how long straightening a 12 MP photo takes. Only Chromium's fake camera and a
  drawn "card" have run it.
