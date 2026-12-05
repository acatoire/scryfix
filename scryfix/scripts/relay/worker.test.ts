// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../../../relay/worker.js'

const env = { ALLOWED_ORIGIN: 'https://acatoire.github.io', GITHUB_CLIENT_ID: 'app-client-id' }
const upstreamFetch = vi.fn()

function post(path: string, body = '', origin: string | null = env.ALLOWED_ORIGIN): Request {
  return new Request(`https://relay.example${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(origin ? { Origin: origin } : {}) },
    body,
  })
}

function sentBody(): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(upstreamFetch.mock.calls[0][1].body as string))
}

beforeEach(() => {
  upstreamFetch.mockReset()
  upstreamFetch.mockResolvedValue(
    new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', upstreamFetch)
})

afterEach(() => vi.unstubAllGlobals())

describe('CORS relay', () => {
  it('asks GitHub for a device code with its own client id and scope, ignoring what the caller sent', async () => {
    const response = await worker.fetch(post('/login/device/code', 'client_id=someone-else&scope=repo+admin%3Aorg'), env)

    expect(response.status).toBe(200)
    expect(upstreamFetch.mock.calls[0][0]).toBe('https://github.com/login/device/code')
    expect(sentBody()).toEqual({ client_id: 'app-client-id', scope: 'public_repo' })
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(env.ALLOWED_ORIGIN)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it('forwards only the device code when polling for the token', async () => {
    const deviceCode = 'a'.repeat(40)
    await worker.fetch(
      post('/login/oauth/access_token', `device_code=${deviceCode}&client_id=other&grant_type=password&code=x`),
      env,
    )

    expect(upstreamFetch.mock.calls[0][0]).toBe('https://github.com/login/oauth/access_token')
    expect(sentBody()).toEqual({
      client_id: 'app-client-id',
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    })
  })

  it.each([
    ['missing', ''],
    ['malformed', 'device_code=has spaces&x=1'],
    ['oversized', `device_code=${'a'.repeat(3000)}`],
  ])('rejects a %s device code without calling GitHub', async (_label, body) => {
    const response = await worker.fetch(post('/login/oauth/access_token', body), env)
    expect([400, 413]).toContain(response.status)
    expect(upstreamFetch).not.toHaveBeenCalled()
  })

  it('refuses another origin, or none', async () => {
    expect((await worker.fetch(post('/login/device/code', '', 'https://evil.example'), env)).status).toBe(403)
    expect((await worker.fetch(post('/login/device/code', '', null), env)).status).toBe(403)
    expect(upstreamFetch).not.toHaveBeenCalled()
  })

  it('serves only the two Device Flow paths, and only POST', async () => {
    expect((await worker.fetch(post('/login/oauth/authorize'), env)).status).toBe(404)
    expect((await worker.fetch(post('/acatoire/scryfix'), env)).status).toBe(404)
    const get = new Request('https://relay.example/login/device/code', { headers: { Origin: env.ALLOWED_ORIGIN } })
    expect((await worker.fetch(get, env)).status).toBe(404)
    expect(upstreamFetch).not.toHaveBeenCalled()
  })

  it('answers the CORS preflight', async () => {
    const preflight = new Request('https://relay.example/login/device/code', {
      method: 'OPTIONS',
      headers: { Origin: env.ALLOWED_ORIGIN },
    })
    const response = await worker.fetch(preflight, env)
    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST')
  })

  it('passes GitHub errors through as they are (authorization_pending is a 200 with an error field)', async () => {
    upstreamFetch.mockResolvedValue(new Response(JSON.stringify({ error: 'authorization_pending' }), { status: 200 }))
    const response = await worker.fetch(post('/login/oauth/access_token', `device_code=${'b'.repeat(40)}`), env)
    expect(await response.json()).toEqual({ error: 'authorization_pending' })
  })

  it('answers 502 with CORS headers when GitHub cannot be reached', async () => {
    upstreamFetch.mockRejectedValue(new Error('network'))
    const response = await worker.fetch(post('/login/device/code'), env)
    expect(response.status).toBe(502)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(env.ALLOWED_ORIGIN)
    expect(await response.json()).toMatchObject({ error: 'relay_upstream_error' })
  })

  it('refuses a caller over the rate limit without calling GitHub, counting by IP address', async () => {
    const limit = vi.fn().mockResolvedValue({ success: false })
    const request = post('/login/device/code')
    request.headers.set('CF-Connecting-IP', '203.0.113.7')
    const response = await worker.fetch(request, { ...env, RATE_LIMITER: { limit } })

    expect(response.status).toBe(429)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(env.ALLOWED_ORIGIN)
    expect(limit).toHaveBeenCalledWith({ key: '203.0.113.7' })
    expect(upstreamFetch).not.toHaveBeenCalled()
  })

  it('forwards a caller under the rate limit, and does not count a preflight or a refused request', async () => {
    const limit = vi.fn().mockResolvedValue({ success: true })
    const limited = { ...env, RATE_LIMITER: { limit } }
    const preflight = new Request('https://relay.example/login/device/code', {
      method: 'OPTIONS',
      headers: { Origin: env.ALLOWED_ORIGIN },
    })
    await worker.fetch(preflight, limited)
    await worker.fetch(post('/acatoire/scryfix'), limited)
    expect(limit).not.toHaveBeenCalled()

    expect((await worker.fetch(post('/login/device/code'), limited)).status).toBe(200)
    expect(limit).toHaveBeenCalledTimes(1)
  })

  it('answers 500 rather than relaying anything when it is not configured', async () => {
    const response = await worker.fetch(post('/login/device/code'), { ALLOWED_ORIGIN: env.ALLOWED_ORIGIN })
    expect(response.status).toBe(500)
    expect(upstreamFetch).not.toHaveBeenCalled()
  })
})
