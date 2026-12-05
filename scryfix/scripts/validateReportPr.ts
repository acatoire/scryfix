// CLI for the report-PR check — run by .github/workflows/validate-reports.yml, and usable locally:
//
//   git diff --no-renames --name-status -z origin/main...HEAD > /tmp/changed
//   node scripts/validateReportPr.ts --root .. --changed /tmp/changed
//
// Runs as plain Node (type-stripping, no build step), so it only uses erasable TypeScript and
// imports its sibling with the `.ts` extension. The rules themselves live in
// ./reportPr/checkReportPr.ts.
//
// In CI this file and the schema come from the *base* branch while `--root` points at the PR's
// tree, so a PR can't loosen the rules it is checked against. Nothing under `--root` is ever
// imported or executed — it is only read.

import { appendFileSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { checkReportPr, parseNameStatusZ, type CheckIssue, type RepoReader } from './reportPr/checkReportPr.ts'

const here = dirname(fileURLToPath(import.meta.url))

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    changed: { type: 'string' },
    schema: { type: 'string', default: join(here, '..', 'schema', 'report.schema.json') },
  },
})

if (!values.root || !values.changed) {
  console.error('Usage: node scripts/validateReportPr.ts --root <repo checkout> --changed <name-status -z file> [--schema <file>]')
  process.exit(2)
}

const root = resolve(values.root)

const repo: RepoReader = {
  stat(path) {
    try {
      // lstat, not stat: a symlink must be reported as "not a regular file", never followed out
      // of the checkout.
      const stat = lstatSync(join(root, path))
      return { size: stat.size, isRegularFile: stat.isFile() }
    } catch {
      return null
    }
  },
  read(path) {
    return readFileSync(join(root, path))
  },
  list(dir) {
    try {
      return readdirSync(join(root, dir))
    } catch {
      return []
    }
  },
}

const ajv = new Ajv2020({ allErrors: true })
const validate = ajv.compile(JSON.parse(readFileSync(values.schema, 'utf8')))

const result = checkReportPr({
  changed: parseNameStatusZ(readFileSync(values.changed, 'utf8')),
  repo,
  validateSchema(data) {
    if (validate(data)) return []
    return (validate.errors ?? []).map((error) => `${error.instancePath || '(root)'} ${error.message}`)
  },
})

// Paths and messages carry text chosen by the PR author. Printed raw, a newline in one of them
// could start a line with `::` and be read by the runner as a workflow command — so anything that
// reaches stdout is flattened to a single line first.
function oneLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ')
}

function annotation(issue: CheckIssue): string {
  const escapeData = (text: string) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
  const escapeProperty = (text: string) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C')
  return `::error file=${escapeProperty(issue.path)}::${escapeData(issue.message)}`
}

function writeSummary(markdown: string): void {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown)
}

if (!result.isReportPr) {
  console.log('No report files changed — nothing to validate.')
  process.exit(0)
}

if (result.errors.length === 0) {
  console.log('Report pull request is valid.')
  writeSummary('### ✅ Report validation passed\n')
  process.exit(0)
}

console.log(`Report pull request has ${result.errors.length} problem(s):\n`)
for (const issue of result.errors) {
  console.log(`  ${oneLine(issue.path)}: ${oneLine(issue.message)}`)
}
if (process.env.GITHUB_ACTIONS) {
  for (const issue of result.errors) console.log(annotation(issue))
}

const cell = (text: string) => oneLine(text).replace(/\|/g, '\\|').replace(/</g, '&lt;')
writeSummary(
  [
    `### ❌ Report validation failed — ${result.errors.length} problem(s)`,
    '',
    '| File | Problem |',
    '|---|---|',
    ...result.errors.map((issue) => `| \`${cell(issue.path).replace(/`/g, "'")}\` | ${cell(issue.message)} |`),
    '',
    'See `doc/report-pr-validation.md` for the rules.',
    '',
  ].join('\n'),
)
process.exit(1)
