import { afterEach, describe, expect, it, vi } from 'vitest'
import { login, logout, setupAuth } from '../auth'

const fetchArgs = (fetchMock: ReturnType<typeof vi.fn>, call = 0) =>
  fetchMock.mock.calls[call] as [string, RequestInit]

const okResponse = () =>
  new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('auth requests', () => {
  it('sends the browser time zone string only with the initial setup request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse())
    vi.stubGlobal('fetch', fetchMock)

    await setupAuth('setup-token', 'very-long-password', 'Asia/Shanghai')

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/auth/setup')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      setupToken: 'setup-token',
      password: 'very-long-password',
      timeZone: 'Asia/Shanghai',
    })
  })

  it('keeps the ordinary login request free of any time zone field', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse())
    vi.stubGlobal('fetch', fetchMock)

    await login('very-long-password')

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/auth/login')
    expect(init.method).toBe('POST')
    const body: unknown = JSON.parse(String(init.body))
    expect(body).toEqual({ password: 'very-long-password' })
    expect(body).not.toHaveProperty('timeZone')
  })

  it('logs out with POST and no body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse())
    vi.stubGlobal('fetch', fetchMock)

    await logout()

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/auth/logout')
    expect(init.method).toBe('POST')
    expect(init.body).toBeUndefined()
  })
})
