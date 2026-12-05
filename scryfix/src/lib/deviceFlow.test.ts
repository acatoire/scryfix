import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DeviceFlowError,
  getDeviceFlowConfig,
  pollForToken,
  requestDeviceCode,
  type DeviceCode,
} from './deviceFlow'

const config = { relayUrl: 'https://relay.example' }
const code: DeviceCode = {
  deviceCode: 'dev',
  userCode: 'ABCD-1234',
  verificationUri: 'https://github.com/login/device',
  expiresIn: 900,
  interval: 5,
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

afterEach(() => vi.unstubAllEnvs())

describe('getDeviceFlowConfig', () => {
  it('is null when env is not set', () => {
    vi.stubEnv('VITE_CORS_RELAY_URL', '')
    expect(getDeviceFlowConfig()).toBeNull()
  })

  it('reads the relay url and trims trailing slashes off it', () => {
    vi.stubEnv('VITE_CORS_RELAY_URL', 'https://relay.example//')
    expect(getDeviceFlowConfig()).toEqual({ relayUrl: 'https://relay.example' })
  })
})

describe('requestDeviceCode', () => {
  it('posts to the relay and maps the response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        device_code: 'dev',
        user_code: 'ABCD-1234',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      }),
    )
    const result = await requestDeviceCode(config, fetchImpl)
    expect(result).toEqual(code)
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://relay.example/login/device/code',
      // The client id and the scope are the relay's business, not the page's.
      expect.objectContaining({ method: 'POST', body: '' }),
    )
  })

  it('never takes the link to follow, nor unbounded timings, from the response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        device_code: 'd',
        user_code: 'u',
        verification_uri: 'https://evil.example/login',
        expires_in: 999_999,
        interval: 0,
      }),
    )
    expect(await requestDeviceCode(config, fetchImpl)).toMatchObject({
      verificationUri: 'https://github.com/login/device',
      expiresIn: 900,
      interval: 5,
    })
  })

  it('applies defaults for optional fields', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ device_code: 'd', user_code: 'u' }))
    expect(await requestDeviceCode(config, fetchImpl)).toMatchObject({
      verificationUri: 'https://github.com/login/device',
      expiresIn: 900,
      interval: 5,
    })
  })

  it('throws on an HTTP error', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}, false, 500))
    await expect(requestDeviceCode(config, fetchImpl)).rejects.toBeInstanceOf(DeviceFlowError)
  })

  it('throws with GitHub error text when no code is returned', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ error_description: 'bad client' }))
    await expect(requestDeviceCode(config, fetchImpl)).rejects.toThrow('bad client')
  })

  it('has a generic message when GitHub gives no reason', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}))
    await expect(requestDeviceCode(config, fetchImpl)).rejects.toThrow('did not return a device code')
  })
})

describe('pollForToken', () => {
  it('waits through pending responses and returns the token', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'authorization_pending' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'gho_token' }))
    const sleep = vi.fn().mockResolvedValue(undefined)

    expect(await pollForToken(config, code, { fetchImpl, sleep })).toBe('gho_token')
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith(5000, undefined)
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://relay.example/login/oauth/access_token',
      expect.objectContaining({ body: 'device_code=dev' }),
    )
  })

  it('keeps polling through a dropped request or a server error', async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse({}, false, 502))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'gho_token' }))

    expect(await pollForToken(config, code, { fetchImpl, sleep: async () => {} })).toBe('gho_token')
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('gives up after five failed requests in a row', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(pollForToken(config, code, { fetchImpl, sleep: async () => {} })).rejects.toThrow('Could not reach')
    expect(fetchImpl).toHaveBeenCalledTimes(5)
  })

  it('does not retry an answer that is a real refusal', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}, false, 403))
    await expect(pollForToken(config, code, { fetchImpl, sleep: async () => {} })).rejects.toThrow('403')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('stops as soon as it is cancelled, even in the middle of a request', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn().mockImplementation(async () => {
      controller.abort()
      throw new DOMException('Aborted', 'AbortError')
    })
    await expect(
      pollForToken(config, code, { fetchImpl, sleep: async () => {}, signal: controller.signal }),
    ).rejects.toThrow('cancelled')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('never polls faster than every 5 seconds, whatever the code says', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ access_token: 't' }))
    const sleep = vi.fn().mockResolvedValue(undefined)
    await pollForToken(config, { ...code, interval: 0 }, { fetchImpl, sleep })
    expect(sleep).toHaveBeenCalledWith(5000, undefined)
  })

  it('backs off by 5s on slow_down', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'slow_down' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 't' }))
    const sleep = vi.fn().mockResolvedValue(undefined)

    await pollForToken(config, code, { fetchImpl, sleep })
    expect(sleep).toHaveBeenNthCalledWith(2, 10_000, undefined)
  })

  it.each([
    ['expired_token', 'expired'],
    ['access_denied', 'denied'],
    ['weird', 'weird'],
  ])('fails on %s', async (error, message) => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ error }))
    await expect(pollForToken(config, code, { fetchImpl, sleep: async () => {} })).rejects.toThrow(message)
  })

  it('stops when aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchImpl = vi.fn()
    await expect(
      pollForToken(config, code, { fetchImpl, sleep: async () => {}, signal: controller.signal }),
    ).rejects.toThrow('cancelled')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('gives up once the code has expired', async () => {
    await expect(
      pollForToken(config, { ...code, expiresIn: 0 }, { fetchImpl: vi.fn(), sleep: async () => {} }),
    ).rejects.toThrow('expired')
  })
})
