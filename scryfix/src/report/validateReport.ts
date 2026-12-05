import type { Report } from './types'

export interface ReportValidationResult {
  valid: boolean
  errors: string[]
}

// The validator is generated from schema/report.schema.json when the app is built (the
// `report-schema-validator` plugin in vite.config.ts) rather than compiled here with ajv: ajv
// compiles with `new Function`, which the production Content-Security-Policy forbids.
// Loaded on demand — it is only needed once someone submits or opens a report, and most visitors
// never do.
export async function validateReport(report: Report): Promise<ReportValidationResult> {
  const { default: validate } = await import('virtual:report-validator')

  if (validate(report)) return { valid: true, errors: [] }
  const errors = (validate.errors ?? []).map((error) => `${error.instancePath || '(root)'} ${error.message}`)
  return { valid: false, errors }
}
