# Report PR validation

Reports are submitted as pull requests, and the wizard is not the only way to open one — anyone can
push a branch with arbitrary files under `/reports`. `.github/workflows/validate-reports.yml` checks
every pull request automatically, so a reviewer only has to judge whether a report is *true*, not
whether it is well-formed.

- Rules (pure, unit-tested): `scryfix/scripts/reportPr/checkReportPr.ts`
- CLI the workflow runs: `scryfix/scripts/validateReportPr.ts`
- Schema: `scryfix/schema/report.schema.json` — see [`report-schema.md`](report-schema.md)

## What is checked

A PR is a **report PR** as soon as it changes any file under `reports/` other than a `README.md`.
For a report PR:

| Rule | Why |
|---|---|
| It changes nothing outside `reports/` (and no `README.md` inside it). | Code, workflow or doc changes riding along with a report would get a data-level review. |
| Every changed `*.json` is valid UTF-8 JSON, at most 100 KB, and matches the report schema. | Consumers and the app's own dashboard read these files blindly. |
| The file is named `{report_id}.json`. | One report, one predictable file. |
| It sits in `reports/{card.set}/{card.collector_number}/`, or `reports/_unlisted/{set_code}/{collector_number_hash}/` for an unlisted printing. | The path is how reports for a card are found; it must match the content. |
| `incomplete` is `true` exactly when `missing` is non-empty. | The dashboard's "needs completion" flag relies on it. |
| Every `type: "image"` entry of `fix_files` / `evidence` is a plain file name, prefixed `{report_id}_`, that exists in the same folder, listed once. | No dangling references, no paths pointing elsewhere in the repo. |
| Every other file in the folder is listed by a report in that folder. | No orphan files accumulating in the repo. |
| Each attachment added or changed is `png`, `jpg`/`jpeg`, `gif`, `webp` or `avif`, at most 10 MB, and its content really is that format (checked from the file's first bytes). | The extension is whatever the author typed; the repo is permanent storage. |
| Every file is a regular file — no symlinks or submodules. | A symlink could point anywhere. |

Rules are evaluated per folder on the state it is in **after** the PR, so deleting an image a report
still lists is caught too. A report already in the folder that the PR doesn't touch is not re-judged
against the schema — an old report that predates a schema change must not block a new one.

Not checked: whether the card exists on Scryfall, and whether the report is correct. That is the
reviewer's job.

Limits live at the top of `checkReportPr.ts` (`DEFAULT_MAX_IMAGE_BYTES`, `DEFAULT_MAX_JSON_BYTES`,
`EXTENSION_KINDS`). `expectedReportFolder()` there mirrors `reportBasePath()` in
`src/lib/github.ts` — change them together, or the app will open PRs this check rejects.

## How the workflow stays safe

- It uses `pull_request`, so a fork's PR runs with a read-only token and no secrets.
- The PR's tree is checked out as **data**: it is read, never installed, imported or executed.
- The validator and the schema are taken from the **base** branch, so a PR can't relax the rules it
  is checked against. (Only on a base branch that predates the validator — the PR introducing it —
  does the workflow fall back to the PR's own copy.)
- Text from the PR (paths, report fields) is flattened to one line before it is printed, so it
  can't inject workflow commands into the log.

One limit to keep in mind: with `pull_request`, GitHub runs the workflow file from the PR itself. A
PR that edits `.github/workflows/validate-reports.yml` can therefore neuter its own check — treat
any report PR that touches `.github/` as hostile. Making this check **required** in branch
protection doesn't close that gap either; reviewing the "Files changed" tab does.

## Running it locally

From `scryfix/`:

```bash
git diff --no-renames --name-status -z origin/main...HEAD > /tmp/changed
pnpm run validate:reports --root .. --changed /tmp/changed
```

Exit code 0 when the PR is valid (or touches no report), 1 with one line per problem otherwise.
