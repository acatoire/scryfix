import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'
import { configDefaults, defineConfig, type Plugin } from 'vitest/config'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'

// See doc/scryfall-integration.md for the reasoning behind every origin listed here — update that
// doc's table alongside this string whenever a new external call/asset is added.
// `relayUrl` is the CORS relay of the Device Flow sign-in (phase 3 item 5): its origin is only
// allowed when one is configured at build time.
function contentSecurityPolicy(relayUrl: string | undefined): string {
  const relayOrigin = relayUrl ? ` ${new URL(relayUrl).origin}` : ''
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    `connect-src 'self' https://api.scryfall.com https://api.github.com https://raw.githubusercontent.com${relayOrigin}`,
    "img-src 'self' blob: https://*.scryfall.io https://raw.githubusercontent.com",
    "style-src 'self'",
    "script-src 'self'",
    "font-src 'self'",
  ].join('; ')
}

// Only for the production build, never the dev server: @vitejs/plugin-react's dev-time
// React-Refresh preamble is an inline <script> injected into index.html, which a script-src
// without 'unsafe-inline' would block — see doc/scryfall-integration.md.
function injectProductionCsp(relayUrl: string | undefined): Plugin {
  return {
    name: 'inject-csp-meta',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(relayUrl) },
        injectTo: 'head-prepend',
      },
    ],
  }
}

// The report schema, compiled to plain validation code at build time and served as the module
// `virtual:report-validator` (see src/report/validateReport.ts).
// Why not `new Ajv().compile(schema)` in the browser: ajv builds its validator with `new Function`,
// which the production CSP (`script-src 'self'`, no 'unsafe-eval') refuses. That made every submit
// hang and every report on the dashboard "unreadable" on the deployed site, while all unit tests —
// jsdom has no CSP — stayed green. The end-to-end tests (e2e/) run the real build and caught it.
const VALIDATOR_MODULE = 'virtual:report-validator'
const SCHEMA_FILE = fileURLToPath(new URL('./schema/report.schema.json', import.meta.url))

function reportSchemaValidator(): Plugin {
  const require = createRequire(import.meta.url)
  return {
    name: 'report-schema-validator',
    resolveId: (id) => (id === VALIDATOR_MODULE ? `\0${VALIDATOR_MODULE}` : undefined),
    load(id) {
      if (id !== `\0${VALIDATOR_MODULE}`) return undefined
      this.addWatchFile(SCHEMA_FILE)
      const { Ajv2020 } = require('ajv/dist/2020') as typeof import('ajv/dist/2020.js')
      const standaloneCode = (require('ajv/dist/standalone') as { default: (ajv: unknown, validate: unknown) => string })
        .default
      const ajv = new Ajv2020({ allErrors: true, code: { source: true, esm: true } })
      const code = standaloneCode(ajv, ajv.compile(JSON.parse(readFileSync(SCHEMA_FILE, 'utf8'))))
      // The generated code still `require()`s ajv's small runtime helpers (e.g. the code-point
      // counter behind minLength) — turned into imports so the bundler can inline them.
      const imports: string[] = []
      const body = code.replace(/require\("([^"]+)"\)\.default/g, (_match, path: string) => {
        const name = `__ajvRuntime${imports.length}`
        imports.push(`import * as ${name}Module from ${JSON.stringify(path)};`)
        imports.push(`const ${name} = ${name}Module.default?.default ?? ${name}Module.default;`)
        return name
      })
      if (body.includes('require(')) this.error('report-schema-validator: unhandled require() in generated code')
      return `${imports.join('\n')}\n${body.replace(/^"use strict";/, '')}`
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => ({
  // Served from https://acatoire.github.io/scryfix/ — a repo subpath, not the domain root.
  // Only applies to `vite build`; the dev server still serves from `/`.
  base: command === 'build' ? '/scryfix/' : '/',
  plugins: [
    react(),
    reportSchemaValidator(),
    babel({ presets: [reactCompilerPreset()] }),
    // loadEnv, not process.env: the app reads VITE_CORS_RELAY_URL through import.meta.env, which
    // also takes it from .env files — the CSP must see the same value, or a relay configured in
    // .env.production would be called by the app and blocked by the page's own policy.
    ...(command === 'build'
      ? [injectProductionCsp(loadEnv(mode, process.cwd(), 'VITE_').VITE_CORS_RELAY_URL)]
      : []),
  ],
  test: {
    environment: 'jsdom',
    // e2e/ holds Playwright specs (`pnpm run e2e`), which vitest would otherwise pick up by name.
    exclude: [...configDefaults.exclude, 'e2e/**'],
    setupFiles: ['./src/setupTests.ts'],
    // json-summary feeds the coverage badge generated in .github/workflows/deploy.yml.
    // `all: true` instruments every src file, not just ones a test happens to import — otherwise
    // the untested React components would be invisible to the % instead of dragging it down.
    coverage: {
      reporter: ['text', 'json-summary'],
      all: true,
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/main.tsx', 'src/setupTests.ts', 'src/test-utils/**'],
    },
  },
}))
