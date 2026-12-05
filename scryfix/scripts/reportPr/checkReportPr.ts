// Rules a report pull request must satisfy — the pure half of the report-PR CI check
// (.github/workflows/validate-reports.yml). Everything here works on data handed in by the caller
// (changed-file list, a read-only view of the PR's tree, a schema validator), so it runs unchanged
// under Vitest with an in-memory tree. The CLI wrapper is ../validateReportPr.ts.
//
// Every string that reaches this module — paths, file contents, every field of a report.json —
// was written by whoever opened the PR. Nothing is trusted, nothing is executed.

export interface ChangedFile {
  // git's --name-status letter: A(dded), M(odified), D(eleted), T(ype changed)…
  status: string
  path: string
}

export interface FileStat {
  size: number
  // false for a symlink, submodule or directory — only plain files are acceptable in /reports.
  isRegularFile: boolean
}

// Read-only view of the PR's tree, paths relative to the repo root with `/` separators.
export interface RepoReader {
  stat(path: string): FileStat | null
  read(path: string): Uint8Array
  // Names (not paths) of the entries directly inside `dir`; empty when it doesn't exist.
  list(dir: string): string[]
}

export interface CheckIssue {
  path: string
  message: string
}

export interface CheckResult {
  // false when the PR touches no report file at all — the check then has nothing to say.
  isReportPr: boolean
  errors: CheckIssue[]
}

export interface CheckOptions {
  changed: ChangedFile[]
  repo: RepoReader
  // Returns human-readable schema errors, empty when `data` matches report.schema.json.
  validateSchema: (data: unknown) => string[]
  maxImageBytes?: number
  maxJsonBytes?: number
}

export const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const DEFAULT_MAX_JSON_BYTES = 100 * 1024

type ImageKind = 'png' | 'jpeg' | 'gif' | 'webp' | 'avif'

const EXTENSION_KINDS: Record<string, ImageKind> = {
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  gif: 'gif',
  webp: 'webp',
  avif: 'avif',
}

export const ALLOWED_IMAGE_EXTENSIONS = Object.keys(EXTENSION_KINDS)

function startsWithBytes(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte)
}

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0))
}

// Identifies an image from its first bytes — a file's extension is whatever the PR author typed,
// so `.png` on an HTML page or an executable must not get through on the name alone.
export function sniffImageKind(bytes: Uint8Array): ImageKind | null {
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (startsWithBytes(bytes, ascii('GIF87a')) || startsWithBytes(bytes, ascii('GIF89a'))) return 'gif'
  if (startsWithBytes(bytes, ascii('RIFF')) && startsWithBytes(bytes, ascii('WEBP'), 8)) return 'webp'
  if (
    startsWithBytes(bytes, ascii('ftyp'), 4) &&
    (startsWithBytes(bytes, ascii('avif'), 8) || startsWithBytes(bytes, ascii('avis'), 8))
  ) {
    return 'avif'
  }
  return null
}

function dirname(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '' : path.slice(0, index)
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index <= 0 ? '' : name.slice(index + 1).toLowerCase()
}

// The folder READMEs are documentation that happens to live under /reports, not report data.
export function isReportFile(path: string): boolean {
  return path.startsWith('reports/') && basename(path) !== 'README.md'
}

function formatBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`
}

// The subset of a report this check reads once the schema has vouched for its shape.
interface ReportShape {
  report_id: string
  card: { set: string; collector_number: string }
  unlisted: { is_unlisted: boolean; set_code: string | null; collector_number_hash: string | null }
  evidence: Array<{ type: string; path?: string }>
  fix_files: Array<{ type: string; path?: string }>
  incomplete: boolean
  missing: string[]
}

// Mirrors reportBasePath() in src/lib/github.ts — the two must agree, or the app would open PRs
// this check rejects.
export function expectedReportFolder(report: ReportShape): string {
  if (report.unlisted.is_unlisted) {
    return `reports/_unlisted/${report.unlisted.set_code}/${report.unlisted.collector_number_hash ?? 'unknown'}`
  }
  return `reports/${report.card.set}/${report.card.collector_number}`
}

function imagePathsOf(report: ReportShape): string[] {
  return [...report.fix_files, ...report.evidence]
    .filter((item) => item.type === 'image' && typeof item.path === 'string')
    .map((item) => item.path as string)
}

function parseJson(bytes: Uint8Array): { ok: true; data: unknown } | { ok: false } {
  try {
    return { ok: true, data: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  } catch {
    return { ok: false }
  }
}

export function checkReportPr({
  changed,
  repo,
  validateSchema,
  maxImageBytes = DEFAULT_MAX_IMAGE_BYTES,
  maxJsonBytes = DEFAULT_MAX_JSON_BYTES,
}: CheckOptions): CheckResult {
  const reportChanges = changed.filter((file) => isReportFile(file.path))
  if (reportChanges.length === 0) return { isReportPr: false, errors: [] }

  const errors: CheckIssue[] = []
  const fail = (path: string, message: string) => errors.push({ path, message })

  // A report PR is reviewed as data. Code, workflow or doc changes riding along with one would get
  // a far lighter look than they deserve, so the two never mix.
  for (const file of changed) {
    if (!isReportFile(file.path)) {
      fail(file.path, 'A report pull request may only change report files under reports/ — move this change to its own PR.')
    }
  }

  const changedPaths = new Set(reportChanges.filter((file) => file.status !== 'D').map((file) => file.path))

  // Rules are checked per folder, on the state the folder is in *after* the PR: that is what
  // catches a deleted image a report still points at, or an image nothing points at any more.
  const folders = [...new Set(reportChanges.map((file) => dirname(file.path)))].sort()

  for (const folder of folders) {
    const names = repo.list(folder).sort()
    const referenced = new Set<string>()

    for (const name of names.filter((entry) => extensionOf(entry) === 'json')) {
      const path = `${folder}/${name}`
      const stat = repo.stat(path)
      if (!stat?.isRegularFile) {
        fail(path, 'Must be a regular file (not a symlink, submodule or directory).')
        continue
      }
      if (stat.size > maxJsonBytes) {
        fail(path, `Report is ${formatBytes(stat.size)}, over the ${formatBytes(maxJsonBytes)} limit.`)
        continue
      }
      const parsed = parseJson(repo.read(path))
      if (!parsed.ok) {
        fail(path, 'Not valid UTF-8 JSON.')
        continue
      }
      const schemaErrors = validateSchema(parsed.data)
      if (schemaErrors.length > 0) {
        // An untouched report that predates a schema change is not this PR's problem.
        if (changedPaths.has(path)) {
          for (const message of schemaErrors) fail(path, `Schema: ${message}`)
        }
        continue
      }
      const report = parsed.data as ReportShape
      const images = imagePathsOf(report)
      for (const image of images) referenced.add(image)

      if (changedPaths.has(path)) {
        if (name !== `${report.report_id}.json`) {
          fail(path, `File must be named after its report_id: expected ${JSON.stringify(`${report.report_id}.json`)}.`)
        }
        const expected = expectedReportFolder(report)
        if (folder !== expected) {
          fail(path, `Report is in the wrong folder for its card: expected ${JSON.stringify(expected)}.`)
        }
        if (report.incomplete !== report.missing.length > 0) {
          fail(path, '"incomplete" must be true exactly when "missing" lists at least one step.')
        }
        if (new Set(images).size !== images.length) {
          fail(path, 'The same image path is listed more than once in fix_files/evidence.')
        }
      }

      for (const image of new Set(images)) {
        if (image.includes('/') || image.includes('\\')) {
          fail(path, `Image path ${JSON.stringify(image)} must be a plain file name in the report's own folder.`)
        } else if (!image.startsWith(`${report.report_id}_`)) {
          fail(path, `Image ${JSON.stringify(image)} must be named ${JSON.stringify(`${report.report_id}_…`)}.`)
        } else if (!repo.stat(`${folder}/${image}`)) {
          fail(path, `Image ${JSON.stringify(image)} is listed in the report but missing from the folder.`)
        }
      }
    }

    for (const name of names.filter((entry) => extensionOf(entry) !== 'json' && entry !== 'README.md')) {
      const path = `${folder}/${name}`
      const stat = repo.stat(path)
      if (!stat) continue
      if (!stat.isRegularFile) {
        // A sub-folder is fine (e.g. reports/{set}/ holding one folder per collector number) —
        // only what the PR itself added has to be a plain file.
        if (changedPaths.has(path)) fail(path, 'Must be a regular file (not a symlink, submodule or directory).')
        continue
      }
      if (!referenced.has(name)) {
        fail(path, 'No report.json in this folder lists this file in fix_files or evidence.')
      }
      // Size and content only matter for what this PR brings in.
      if (!changedPaths.has(path)) continue

      const kind = EXTENSION_KINDS[extensionOf(name)]
      if (!kind) {
        fail(path, `File type not allowed — attachments must be one of: ${ALLOWED_IMAGE_EXTENSIONS.join(', ')}.`)
        continue
      }
      if (stat.size > maxImageBytes) {
        fail(path, `Image is ${formatBytes(stat.size)}, over the ${formatBytes(maxImageBytes)} limit.`)
        continue
      }
      const actual = sniffImageKind(repo.read(path))
      if (actual !== kind) {
        fail(
          path,
          actual
            ? `Content is a ${actual} image but the extension says ${kind} — rename it to match.`
            : `Content is not a recognizable ${kind} image.`,
        )
      }
    }
  }

  return { isReportPr: true, errors }
}

// Parses `git diff --name-status -z --no-renames` output: status and path alternate, each
// NUL-terminated. `-z` is what keeps a path with spaces, quotes or non-ASCII characters (a `★`
// collector number) intact instead of shell-quoted.
export function parseNameStatusZ(output: string): ChangedFile[] {
  const fields = output.split('\0').filter((field) => field.length > 0)
  const files: ChangedFile[] = []
  for (let index = 0; index + 1 < fields.length; index += 2) {
    files.push({ status: fields[index], path: fields[index + 1] })
  }
  return files
}
