// @vitest-environment node
import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import {
  checkReportPr,
  expectedReportFolder,
  isReportFile,
  parseNameStatusZ,
  sniffImageKind,
  type ChangedFile,
  type RepoReader,
} from './checkReportPr.ts'

const schema = JSON.parse(readFileSync(new URL('../../schema/report.schema.json', import.meta.url), 'utf8'))
const validate = new Ajv2020({ allErrors: true }).compile(schema)
function validateSchema(data: unknown): string[] {
  if (validate(data)) return []
  return (validate.errors ?? []).map((error) => `${error.instancePath || '(root)'} ${error.message}`)
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])
const HTML = new TextEncoder().encode('<!doctype html><script>alert(1)</script>')

function makeReport(overrides: Record<string, unknown> = {}) {
  return {
    schema_version: '1.0',
    report_id: 'r1',
    created_at: '2026-01-01T00:00:00.000Z',
    error_type: 'missing_image_language',
    card: {
      set: 'afc',
      collector_number: '183',
      scryfall_id: 'card-1',
      name: 'Cold-Eyed Selkie',
      lang: 'fr',
      scryfall_url: 'https://scryfall.com/card/afc/183',
    },
    unlisted: { is_unlisted: false, set_code: null, collector_number_hash: null },
    details: {},
    description: '',
    evidence: [],
    fix_files: [{ type: 'image', path: 'r1_fix_1.png', purpose: 'correct_card_image' }],
    external_refs: [],
    reporter: { github_username: 'octocat' },
    incomplete: false,
    missing: [],
    ...overrides,
  }
}

type Tree = Record<string, Uint8Array | object | 'symlink'>

// In-memory stand-in for the PR checkout: a plain object value is serialized as JSON, and
// 'symlink' is an entry that exists but isn't a regular file.
function makeRepo(tree: Tree): RepoReader {
  const bytes = (value: Tree[string]): Uint8Array =>
    value instanceof Uint8Array ? value : new TextEncoder().encode(JSON.stringify(value))
  return {
    stat(path) {
      if (!(path in tree)) return null
      const value = tree[path]
      return value === 'symlink' ? { size: 10, isRegularFile: false } : { size: bytes(value).length, isRegularFile: true }
    },
    read(path) {
      return bytes(tree[path])
    },
    list(dir) {
      return Object.keys(tree)
        .filter((path) => path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes('/'))
        .map((path) => path.slice(dir.length + 1))
    },
  }
}

function added(...paths: string[]): ChangedFile[] {
  return paths.map((path) => ({ status: 'A', path }))
}

function run(tree: Tree, changed: ChangedFile[] = added(...Object.keys(tree)), options = {}) {
  return checkReportPr({ changed, repo: makeRepo(tree), validateSchema, ...options })
}

const FOLDER = 'reports/afc/183'
const validTree: Tree = { [`${FOLDER}/r1.json`]: makeReport(), [`${FOLDER}/r1_fix_1.png`]: PNG }

describe('checkReportPr', () => {
  it('accepts a report with its image, at the path the app writes it to', () => {
    expect(run(validTree)).toEqual({ isReportPr: true, errors: [] })
  })

  it('has nothing to say about a PR that touches no report file', () => {
    const result = run({}, added('scryfix/src/App.tsx', 'reports/README.md', 'reports/_unlisted/README.md'))
    expect(result).toEqual({ isReportPr: false, errors: [] })
  })

  it('rejects code or workflow changes riding along with a report', () => {
    const result = run(validTree, added(...Object.keys(validTree), '.github/workflows/deploy.yml', 'reports/README.md'))
    expect(result.errors.map((error) => error.path)).toEqual(['.github/workflows/deploy.yml', 'reports/README.md'])
    expect(result.errors[0].message).toMatch(/only change report files/)
  })

  it('reports every schema violation of a changed report', () => {
    const report = makeReport({ extra: true }) as Record<string, unknown>
    delete report.reporter
    const result = run({ [`${FOLDER}/r1.json`]: report })
    expect(result.errors.map((error) => error.message).join('\n')).toMatch(/Schema: .*reporter/)
    expect(result.errors.map((error) => error.message).join('\n')).toMatch(/additional properties/)
  })

  it('rejects a file that is not JSON at all', () => {
    const result = run({ [`${FOLDER}/r1.json`]: HTML })
    expect(result.errors).toEqual([{ path: `${FOLDER}/r1.json`, message: 'Not valid UTF-8 JSON.' }])
  })

  it('rejects an oversized report.json without parsing it', () => {
    const result = run({ [`${FOLDER}/r1.json`]: makeReport({ description: 'x'.repeat(500) }) }, undefined, {
      maxJsonBytes: 200,
    })
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toMatch(/over the 1 KB limit/)
  })

  it('requires the file to be named after its report_id', () => {
    const result = run({ [`${FOLDER}/other.json`]: makeReport({ fix_files: [] }) })
    expect(result.errors).toEqual([
      { path: `${FOLDER}/other.json`, message: 'File must be named after its report_id: expected "r1.json".' },
    ])
  })

  it('requires the folder to match the card the report is about', () => {
    const result = run({ 'reports/mkm/149/r1.json': makeReport({ fix_files: [] }) })
    expect(result.errors).toEqual([
      {
        path: 'reports/mkm/149/r1.json',
        message: 'Report is in the wrong folder for its card: expected "reports/afc/183".',
      },
    ])
  })

  it('routes unlisted reports under reports/_unlisted/{set}/{key}', () => {
    const unlisted = { is_unlisted: true, set_code: 'ttl', collector_number_hash: 'abcd1234' }
    const report = makeReport({ unlisted, fix_files: [] })
    expect(run({ 'reports/_unlisted/ttl/abcd1234/r1.json': report }).errors).toEqual([])
    expect(run({ [`${FOLDER}/r1.json`]: report }).errors[0].message).toMatch(/expected "reports\/_unlisted\/ttl\/abcd1234"/)
    expect(expectedReportFolder({ ...report, unlisted: { ...unlisted, collector_number_hash: null } })).toBe(
      'reports/_unlisted/ttl/unknown',
    )
  })

  it('rejects an incomplete flag that disagrees with the missing list', () => {
    const result = run({ [`${FOLDER}/r1.json`]: makeReport({ fix_files: [], incomplete: true }) })
    expect(result.errors[0].message).toMatch(/"incomplete" must be true exactly when/)
    expect(run({ [`${FOLDER}/r1.json`]: makeReport({ fix_files: [], incomplete: true, missing: ['fix_files'] }) }).errors).toEqual([])
  })

  it('rejects a report whose listed image is not in the folder', () => {
    const result = run({ [`${FOLDER}/r1.json`]: makeReport() })
    expect(result.errors).toEqual([
      { path: `${FOLDER}/r1.json`, message: 'Image "r1_fix_1.png" is listed in the report but missing from the folder.' },
    ])
  })

  it('rejects image paths that leave the folder or are not prefixed with the report id', () => {
    const fix_files = [
      { type: 'image', path: '../../../scryfix/src/main.tsx' },
      { type: 'image', path: 'someone-else_fix_1.png' },
      { type: 'image', path: 'r1_fix_1.png' },
      { type: 'image', path: 'r1_fix_1.png' },
    ]
    const result = run({ ...validTree, [`${FOLDER}/r1.json`]: makeReport({ fix_files }) })
    expect(result.errors.map((error) => error.message)).toEqual([
      'The same image path is listed more than once in fix_files/evidence.',
      'Image path "../../../scryfix/src/main.tsx" must be a plain file name in the report\'s own folder.',
      'Image "someone-else_fix_1.png" must be named "r1_…".',
    ])
  })

  it('rejects a file no report lists', () => {
    const result = run({ ...validTree, [`${FOLDER}/r1_evidence_9.png`]: PNG })
    expect(result.errors).toEqual([
      {
        path: `${FOLDER}/r1_evidence_9.png`,
        message: 'No report.json in this folder lists this file in fix_files or evidence.',
      },
    ])
  })

  it('rejects attachment types outside the allow-list', () => {
    const fix_files = [{ type: 'image', path: 'r1_fix_1.svg' }]
    const result = run({ [`${FOLDER}/r1.json`]: makeReport({ fix_files }), [`${FOLDER}/r1_fix_1.svg`]: HTML })
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toMatch(/File type not allowed/)
  })

  it('rejects an image over the size limit', () => {
    const result = run(validTree, undefined, { maxImageBytes: 4 })
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toMatch(/Image is 1 KB, over the 1 KB limit/)
  })

  it('rejects a file whose content is not the image its extension claims', () => {
    expect(run({ ...validTree, [`${FOLDER}/r1_fix_1.png`]: HTML }).errors[0].message).toBe(
      'Content is not a recognizable png image.',
    )
    expect(run({ ...validTree, [`${FOLDER}/r1_fix_1.png`]: JPEG }).errors[0].message).toMatch(
      /Content is a jpeg image but the extension says png/,
    )
  })

  it('accepts an upper-case extension, as cameras name their files', () => {
    const fix_files = [{ type: 'image', path: 'r1_fix_1.JPG' }]
    const result = run({ [`${FOLDER}/r1.json`]: makeReport({ fix_files }), [`${FOLDER}/r1_fix_1.JPG`]: JPEG })
    expect(result.errors).toEqual([])
  })

  it('rejects a symlink in place of a report or an image', () => {
    const result = run({ [`${FOLDER}/r1.json`]: makeReport(), [`${FOLDER}/r1_fix_1.png`]: 'symlink' })
    expect(result.errors).toEqual([
      { path: `${FOLDER}/r1_fix_1.png`, message: 'Must be a regular file (not a symlink, submodule or directory).' },
    ])
    expect(run({ [`${FOLDER}/r1.json`]: 'symlink' }).errors[0].message).toMatch(/regular file/)
  })

  it('catches the deletion of an image an untouched report still lists', () => {
    const result = run({ [`${FOLDER}/r1.json`]: makeReport() }, [{ status: 'D', path: `${FOLDER}/r1_fix_1.png` }])
    expect(result.errors).toEqual([
      { path: `${FOLDER}/r1.json`, message: 'Image "r1_fix_1.png" is listed in the report but missing from the folder.' },
    ])
  })

  it('lets a second report complete a folder without re-judging the first one', () => {
    const second = makeReport({ report_id: 'r2', fix_files: [{ type: 'image', path: 'r2_fix_1.png' }] })
    const tree = {
      // Already merged, and no longer schema-valid — not this PR's problem.
      [`${FOLDER}/old.json`]: { schema_version: '0.9' },
      ...validTree,
      [`${FOLDER}/r2.json`]: second,
      [`${FOLDER}/r2_fix_1.png`]: PNG,
    }
    expect(run(tree, added(`${FOLDER}/r2.json`, `${FOLDER}/r2_fix_1.png`)).errors).toEqual([])
  })
})

describe('multi-card report PRs', () => {
  const OTHER = 'reports/afc/184'
  const second = makeReport({
    report_id: 'r2',
    card: { ...makeReport().card, collector_number: '184' },
    fix_files: [{ type: 'image', path: 'r2_fix_1.png' }],
  })

  it('accepts one PR that adds a report folder per card', () => {
    const tree = { ...validTree, [`${OTHER}/r2.json`]: second, [`${OTHER}/r2_fix_1.png`]: PNG }
    expect(run(tree)).toEqual({ isReportPr: true, errors: [] })
  })

  it('checks every folder of the PR, not only the first', () => {
    const tree = { ...validTree, [`${OTHER}/r2.json`]: second }
    expect(run(tree).errors).toEqual([
      { path: `${OTHER}/r2.json`, message: 'Image "r2_fix_1.png" is listed in the report but missing from the folder.' },
    ])
  })
})

describe('helpers', () => {
  it('treats everything under reports/ except the READMEs as a report file', () => {
    expect(isReportFile('reports/afc/183/r1.json')).toBe(true)
    expect(isReportFile('reports/README.md')).toBe(false)
    expect(isReportFile('reports/_unlisted/README.md')).toBe(false)
    expect(isReportFile('scryfix/reports/x.json')).toBe(false)
  })

  it('recognizes each allowed image format from its first bytes', () => {
    const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))
    expect(sniffImageKind(PNG)).toBe('png')
    expect(sniffImageKind(JPEG)).toBe('jpeg')
    expect(sniffImageKind(new Uint8Array(ascii('GIF89a')))).toBe('gif')
    expect(sniffImageKind(new Uint8Array(ascii('RIFF\0\0\0\0WEBPVP8 ')))).toBe('webp')
    expect(sniffImageKind(new Uint8Array([0, 0, 0, 28, ...ascii('ftypavif')]))).toBe('avif')
    expect(sniffImageKind(HTML)).toBeNull()
    expect(sniffImageKind(new Uint8Array())).toBeNull()
  })

  it('parses NUL-separated git name-status output, keeping odd paths intact', () => {
    expect(parseNameStatusZ('A\0reports/afc/183/r1.json\0D\0reports/war/2★/a "b".png\0')).toEqual([
      { status: 'A', path: 'reports/afc/183/r1.json' },
      { status: 'D', path: 'reports/war/2★/a "b".png' },
    ])
    expect(parseNameStatusZ('')).toEqual([])
  })
})
