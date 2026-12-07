// Stateless CORS relay for GitHub's OAuth Device Flow (doc/project-plan.md §4.1, §7).
// github.com/login/device/code and /login/oauth/access_token send no CORS headers and don't answer
// OPTIONS, so a browser can't call them directly. This forwards exactly those two POSTs and adds the
// CORS headers. It holds no secret (Device Flow needs only the public client_id) and no state.
// Calls are capped per IP address by the RATE_LIMITER binding declared in wrangler.toml.
//
// It is deliberately not a general proxy to github.com: the request body is never forwarded as
// received. The client id, the scope and the grant type are fixed here, and the only thing taken
// from the caller is the device code — so the relay can serve Scryfix's own sign-in and nothing
// else, whatever a caller sends (an Origin header is trivially forged outside a browser).
//
// Deploy: `cd relay && npx wrangler deploy`, with ALLOWED_ORIGIN and GITHUB_CLIENT_ID set in
// wrangler.toml. See README.md.

const DEVICE_CODE_PATH = '/login/device/code'
const TOKEN_PATH = '/login/oauth/access_token'
const SCOPE = 'public_repo'
const GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code'
const MAX_BODY_BYTES = 2048
// GitHub's device codes are 40 hex characters today; anything in this shape is forwarded.
const DEVICE_CODE_PATTERN = /^[A-Za-z0-9_-]{8,128}$/

function corsHeaders(allowedOrigin) {
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function json(status, body, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

export default {
  async fetch(request, env) {
    const allowedOrigin = env.ALLOWED_ORIGIN
    const clientId = env.GITHUB_CLIENT_ID
    if (!allowedOrigin || !clientId) {
      return json(500, { error: 'relay_misconfigured', error_description: 'The sign-in relay is not configured.' }, {})
    }
    const cors = corsHeaders(allowedOrigin)

    if (request.headers.get('Origin') !== allowedOrigin) {
      return json(403, { error: 'forbidden_origin', error_description: 'Forbidden origin.' }, cors)
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })

    const { pathname } = new URL(request.url)
    if (request.method !== 'POST' || (pathname !== DEVICE_CODE_PATH && pathname !== TOKEN_PATH)) {
      return json(404, { error: 'not_found', error_description: 'Not found.' }, cors)
    }

    // Counted only once the request is one the relay would forward, so a preflight costs nothing.
    // Without the binding (tests, or a deployment that left it out) the relay runs unlimited.
    if (env.RATE_LIMITER) {
      const { success } = await env.RATE_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' })
      if (!success) {
        return json(429, { error: 'rate_limited', error_description: 'Too many sign-in requests — try again in a minute.' }, cors)
      }
    }

    const params = new URLSearchParams({ client_id: clientId })
    if (pathname === DEVICE_CODE_PATH) {
      params.set('scope', SCOPE)
    } else {
      const raw = await request.text()
      if (raw.length > MAX_BODY_BYTES) {
        return json(413, { error: 'invalid_request', error_description: 'Request too large.' }, cors)
      }
      const deviceCode = new URLSearchParams(raw).get('device_code') ?? ''
      if (!DEVICE_CODE_PATTERN.test(deviceCode)) {
        return json(400, { error: 'invalid_request', error_description: 'Missing or malformed device code.' }, cors)
      }
      params.set('device_code', deviceCode)
      params.set('grant_type', GRANT_TYPE)
    }

    try {
      const upstream = await fetch(`https://github.com${pathname}`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      })
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          ...cors,
          'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
          // The token response must never sit in a cache.
          'Cache-Control': 'no-store',
        },
      })
    } catch {
      return json(502, { error: 'relay_upstream_error', error_description: 'Could not reach GitHub.' }, cors)
    }
  },
}
