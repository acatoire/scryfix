# Report schema

The formal shape of a `report.json` file — one JSON Schema for every wizard, versioned, and enforced before a report
ever reaches GitHub.

**The schema file:** [`scryfix/schema/report.schema.json`](../scryfix/schema/report.schema.json)
(JSON Schema draft 2020-12). Read that file alongside this doc — this doc explains the *why*, the schema file is the
source of truth for the *what*.

## The concept

- **One schema, every wizard.** `error_type` names the wizard (`missing_image_language` today,
  `wrong_image_language`/`unlisted_printing`/`wrong_rules_text`/`wrong_mana_cost`/`wrong_rarity_or_price`/
  `duplicate_entry`/`other` in Phase 3), and every field a wizard collects that *isn't* one of
  the shared ones (`description`, `evidence`, `fix_files`, `external_refs`) goes into `details` — a deliberately
  unconstrained `{"type": "object"}` in the schema. A new wizard never requires a schema change unless it adds a new
  *shared* field. See `doc/project-plan.md` §5.1/§6 for why `details` exists.
- **Everything except `details` is closed.** Every object in the schema — the report itself, `card`,
  `unlisted`, `reporter`, each attachment item — sets `"additionalProperties": false`. This is intentional strictness:
  it means `src/report/types.ts` (the TypeScript shape) and
  `schema/report.schema.json` (the validated shape) **must** be edited together. If they drift — a field added to one
  and not the other — validation starts failing on every report, loudly, instead of silently accepting a report.json
  that doesn't match what the app/other tools actually expect.
- **`schema_version` is a `const`, not a free string.** Right now it's pinned to `"1.0"`. Bumping it is the trigger for
  everything else in the "evolving the schema" section below.

## How the app actually uses it

- **`src/report/validateReport.ts`** — `async function validateReport(report): Promise<{valid, errors}>`. It does not
  run ajv in the browser: the `report-schema-validator` plugin in `vite.config.ts` compiles the schema at build time
  (ajv's standalone mode, *2020-12* build — the default `Ajv` export only understands draft-07) into the module
  `virtual:report-validator`, which is loaded on demand via dynamic `import()`, like `downloadReportZip.ts` lazy-loads
  `jszip`. **This is required, not an optimisation** — ajv compiles with `new Function`, which the production CSP
  forbids (see `ai/decisions.md`). Editing the schema needs nothing else: the validator is regenerated on the next
  build, dev-server reload or test run.
- **Wired into `WizardSummary.tsx`'s `handleSubmit()`**, *before* `submitReports()` is ever called (every report of a multi-card batch is validated). A failing validation
  shows the same error+"Error details" accordion UI used for a GitHub API failure (see `src/lib/github.ts`'s
  `describeGitHubError`), listing every ajv error message — but the report never reaches the network. This is a
  bug-catcher, not a user-facing validation step: if it ever fires for a real user, that means `buildReport()` produced
  something that doesn't match the schema, which is a defect in the app, not something the user did wrong. The error
  copy says exactly that.
- **`resolveJsonModule: true`** in `tsconfig.app.json` is required for `import schema from
  '../../schema/report.schema.json'` to type-check — don't remove it.

## Evolving the schema

Per the original ask for this file: *"will be updated when a new field is added or removed."* When that happens:

1. Update `src/report/types.ts` (the `Report` interface) and `schema/report.schema.json` **together**
   — `additionalProperties: false` means a mismatch fails validation immediately (see above), which is the point, but
   only if both sides actually get edited.
2. Update `buildReport.ts` if the field is populated from wizard answers rather than being fixed.
3. Add a row to the version history table below — this *is* the "trace history of reports schema evolution" the original
   checklist item asked for. Git history of the schema file is the detailed diff; this table is the human-readable index
   into it.
4. If the change is breaking for report.json files **already merged** under `/reports/` (a field renamed or removed, not
   just added), that's a migration, not just a schema edit — there's no migration tooling yet. This doc/table is the
   intended anchor point for that future work, not a promise that it's built.

### Version history

| `schema_version` | Landed    | Changes                                                                                                                                                                                                                                                                                                         |
|------------------|-----------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `1.0`            | Phase 1–2 | Initial schema per `doc/project-plan.md` §6, plus `incomplete`/`missing` (Phase 1 item 3.1 — lets a report ship without a required `fix_files` entry, flagged for the community to complete later; see `ai/decisions.md`). Formalized into `schema/report.schema.json` + `validateReport.ts` in Phase 2 item 3. |
| `1.0` (tightened) | 2026-12 | No field added or removed, so the version is unchanged: `created_at` must be an ISO 8601 date-time, and `card.scryfall_url`, `external_refs[].url` and url-attachment `value` must be absolute `http(s)` links without whitespace (`$defs/httpUrl`). Patterns rather than `format:` keywords, to avoid pulling in `ajv-formats`. Both reports open at the time validated unchanged. The wizard enforces the same rule at input (`src/wizard/url.ts`). |
| `1.0` (unlisted rule) | 2026-12 | Still no field added or removed. When `unlisted.is_unlisted` is `true`, `set_code` must be a set code (`^[a-z0-9]+$`) and `collector_number_hash` an 8-hex-digit key; when `false`, both must be `null`. `collector_number_hash` is the folder key of an unlisted printing — a hash of card name, set code, **normalized** collector number and language (`unlistedKey()` in `buildReport.ts`), not of the collector number alone. For an unlisted report, `card` describes the *sibling* printing the report was started from, not the missing one. |

## Related docs

- `doc/project-plan.md` §6 — the original report schema design this formalizes.
- `ai/decisions.md` — "Report 'incomplete'/'missing' fields are an extension beyond the written schema" (now resolved:
  those fields are formally part of `1.0` in `report.schema.json`).
- `doc/scryfall-integration.md` — the sibling doc for the *other* external contract this app has (Scryfall's API), same
  idea: concept, gotchas, and what to update alongside what.
