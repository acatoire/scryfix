# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Scryfix — a wizard-driven tool that turns Scryfall data errors (missing/mislabeled images, unlisted
printings, etc.) into structured reports, eventually submitted as GitHub PRs so the community and
third-party MTG tools can review/consume fixes directly. Unofficial, not affiliated with Scryfall.

Full technical plan: [`doc/project-plan.md`](doc/project-plan.md). Phased delivery checklists (what's
done, what's next): [`doc/project-plan-deliverables-phase-1.md`](doc/project-plan-deliverables-phase-1.md)
through `-phase-4.md` — check phase 1 first, it's the current milestone. Read the relevant phase file
before starting new work so you land on the next unchecked item rather than re-deriving scope.

Setup/commands/conventions: [`doc/developer-guide.md`](doc/developer-guide.md) — don't duplicate it here,
just the highlights below.

CORS/CSP/rate-limits/scanning-guidelines for the Scryfall integration specifically:
[`doc/scryfall-integration.md`](doc/scryfall-integration.md) — read before touching `src/lib/scryfall.ts`'s
rate-limit buckets or the CSP string in `vite.config.ts`.

Report schema (`scryfix/schema/report.schema.json`) concept, versioning policy, and how
`validateReport.ts` uses it: [`doc/report-schema.md`](doc/report-schema.md) — read before editing
`src/report/types.ts` or the schema file, they must change together.

What CI enforces on a report pull request (schema, path, attachments) and how the workflow stays safe
against untrusted PR content: [`doc/report-pr-validation.md`](doc/report-pr-validation.md) — read before
editing `scryfix/scripts/` or `reportBasePath()` in `src/lib/github.ts`, the folder rule must match.

End-to-end tests (`scryfix/e2e/`, Playwright, GitHub and Scryfall faked — nothing real is ever created):
[`doc/e2e-tests.md`](doc/e2e-tests.md) — add or update a scenario when a change alters a user flow; they run the
production build, so they are the only tests that see the page's CSP.

Manual test plan (what to click through against the real APIs before a release):
[`doc/manual-test-plan.md`](doc/manual-test-plan.md) — **maintain it**: any change that adds or alters
something a user can see or do updates the matching section, and its "Last change" line, in the same PR.

Longer-lived notes only this project's history would know (decisions, gotchas, live-API quirks):
[`ai/`](ai/) — read `ai/decisions.md` before touching the Scryfall client or the wizard/report engine.

## Commands

The app lives in the `scryfix` directory, not the repo root — `cd` there first.

```bash
pnpm install
pnpm dev            # Vite dev server with HMR
pnpm run build      # tsc -b (typecheck) && vite build
pnpm run lint       # ESLint over the whole project
pnpm test           # vitest run — all tests
pnpm vitest run src/lib/scryfall.test.ts   # a single test file
pnpm run e2e        # Playwright end-to-end tests (production build, fake GitHub/Scryfall)
```

No backend, no database — everything is a static SPA. GitHub itself is the eventual persistence/review
layer (Phase 2+); don't introduce a server component.

## Architecture

Five areas, each independently testable via pure functions kept out of React components:

- **`src/lib/scryfall.ts`** — the only place that talks to `api.scryfall.com`. Rate-limits itself
  per Scryfall's hard limits (2/sec for `/cards/search`, 10/sec for everything else) via a per-bucket
  throttle queue — route any new Scryfall call through this module, don't `fetch` it directly.
  `parseScryfallUrl()` distinguishes a lang-code path segment from a slug by checking it against the
  real language list, not by shape (English URLs omit the lang segment entirely; a short slug can
  otherwise look like a lang code — see `ai/decisions.md`).
- **`src/wizard/`** — the JSON-config-driven wizard engine (doc/project-plan.md §5). `types.ts` defines
  the step-kind union (`select` / `text` / `setCode` / `textarea` / `attachments` / `urlList`); a
  wizard is just a `WizardConfig` object (see `wizards/missingImageLanguage.ts`) registered in
  `wizards/index.ts` — new wizards add a config file, not
  engine code. `validation.ts` holds the pure required-field logic (including the "submit as
  incomplete" skip for a required attachments step) so it's testable without mounting a component.
  `WizardEngine.tsx` steps through the config; `WizardSummary.tsx` is the review screen.
- **`src/report/`** — turns wizard answers into the report schema v1.0 (doc/project-plan.md §6).
  `buildReport.ts` is pure: it maps the "well-known" step ids (`fix_files`, `evidence`,
  `external_refs`, `description`) onto fixed schema fields, and buckets anything else into a
  wizard-specific `details` object — so a Phase 3 wizard with new fields doesn't require changes here.
  `downloadReportZip.ts` lazy-loads `jszip` (dynamic import, its own chunk) and bundles `report.json`
  plus every uploaded file into a downloadable zip, named by path convention
  `{report_id}_fix_1.png` / `{report_id}_evidence_1.png` per doc/project-plan.md §4.5.
- **`src/camera/`** — the photo page opened by "Take a photo" on an attachments step. `camera.ts` is the
  only place that touches `getUserMedia`/`ImageCapture` (full-resolution still where the browser has
  it, video frame otherwise, shrunk under the attachment size limit); `level.ts` is the pure maths of
  the spirit level; `geometry.ts` (perspective transform) and `detectCard.ts` (corner proposal) are the
  pure maths of cropping, with `straighten.ts` as their canvas glue and `CropEditor.tsx` as the
  four-corner editor; `PhotoCapture.tsx` is the page, lazy-loaded. Read "Photo page" in
  `ai/decisions.md` before changing how a photo is captured.
- **`src/data/scryfallLanguages.ts`** — static mirror of Scryfall's documented language list, used both
  as wizard `select` options and as the lang-code validation set in the URL parser above.

Tests are colocated (`*.test.ts`/`*.test.tsx` next to the file under test). Component tests run under
jsdom with Testing Library (`vite.config.ts` → `test.environment: 'jsdom'`, setup in
`src/setupTests.ts`); a component that calls `src/lib/scryfall.ts` should mock that module rather than
hit the real network (see `CardLookup.test.tsx`). Shared card fixtures: `src/test-utils/scryfallFixtures.ts`.
Coverage is measured across the whole `src/` tree, not just files a test imports
(`test.coverage.all: true`) — target 80%+ lines; keep that setting when adding new source files, or
untested ones go invisible to the % instead of dragging it down.
