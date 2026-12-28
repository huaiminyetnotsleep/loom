import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getSystemSettings,
  InvalidSystemSettingsResponseError,
  parseSystemSettingsDto,
  SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS,
  systemSettingsQueryKey,
  SystemSettingsRequestTimeoutError,
  updateSystemSettings,
} from '../system-settings'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const fetchArgs = (fetchMock: ReturnType<typeof vi.fn>, call = 0) =>
  fetchMock.mock.calls[call] as [string, RequestInit]

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('system settings requests', () => {
  it('exposes a stable shared query key and a 10 second timeout', () => {
    expect(systemSettingsQueryKey).toEqual(['system-settings'])
    expect(SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS).toBe(10_000)
  })

  it('GETs the effective time zone with an internal abort signal that timeouts can cancel', async () => {
    const body = { timeZone: { kind: 'iana', name: 'Asia/Shanghai' } }
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, body))
    vi.stubGlobal('fetch', fetchMock)

    await expect(getSystemSettings()).resolves.toEqual(body)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/system-settings')
    expect(init.credentials).toBe('same-origin')
    expect(init.method).toBeUndefined()
    expect(init.body).toBeUndefined()
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.signal?.aborted).toBe(false)
  })

  it('clears the timeout timer and external abort listener after success', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(200, { timeZone: { kind: 'fixed-offset', offsetMinutes: 0 } }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    const addSpy = vi.spyOn(controller.signal, 'addEventListener')
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')

    await expect(getSystemSettings(controller.signal)).resolves.toEqual({
      timeZone: { kind: 'fixed-offset', offsetMinutes: 0 },
    })

    expect(vi.getTimerCount()).toBe(0)
    const handler = addSpy.mock.calls[0]?.[1]
    expect(handler).toBeTypeOf('function')
    expect(removeSpy).toHaveBeenCalledWith('abort', handler)
  })

  it('rejects immediately without fetching when the external signal is already aborted', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    controller.abort()

    await expect(getSystemSettings(controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('aborts the in-flight fetch and rejects with AbortError when the external signal aborts', async () => {
    vi.useFakeTimers()
    let internalSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        internalSignal = init.signal ?? undefined
        return new Promise<Response>(() => {})
      }),
    )
    const controller = new AbortController()
    const addSpy = vi.spyOn(controller.signal, 'addEventListener')
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')

    const pending = getSystemSettings(controller.signal)
    const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(internalSignal?.aborted).toBe(false)
    controller.abort()
    await assertion

    expect(internalSignal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    const handler = addSpy.mock.calls[0]?.[1]
    expect(removeSpy).toHaveBeenCalledWith('abort', handler)
  })

  it('times out a hanging GET after 10 seconds, aborts fetch and cleans up resources', async () => {
    vi.useFakeTimers()
    let internalSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        internalSignal = init.signal ?? undefined
        return new Promise<Response>(() => {})
      }),
    )
    const controller = new AbortController()
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')

    const pending = getSystemSettings(controller.signal)
    const assertion = expect(pending).rejects.toBeInstanceOf(SystemSettingsRequestTimeoutError)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS - 1)
    expect(internalSignal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await assertion

    expect(internalSignal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(removeSpy).toHaveBeenCalled()
  })

  it('validates GET and PUT responses instead of trusting unknown payloads', async () => {
    const invalidBodies: unknown[] = [
      null,
      {},
      { timeZone: null },
      { timeZone: { kind: 'iana', name: '' } },
      { timeZone: { kind: 'iana', name: ' Asia/Tokyo ' } },
      { timeZone: { kind: 'iana', name: 'x'.repeat(65) } },
      { timeZone: { kind: 'iana', name: 42 } },
      { timeZone: { kind: 'iana', name: 'Bad Name' } },
      { timeZone: { kind: 'iana', name: 'UTC+8' } },
      { timeZone: { kind: 'iana', name: '+08:00' } },
      { timeZone: { kind: 'iana', name: 'EST' } },
      { timeZone: { kind: 'iana', name: 'SystemV/EST5' } },
      { timeZone: { kind: 'iana', name: 'Etc/GMT+8' } },
      { timeZone: { kind: 'fixed-offset', offsetMinutes: 1000 } },
      { timeZone: { kind: 'fixed-offset', offsetMinutes: 8.5 } },
      { timeZone: { kind: 'other' } },
    ]
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    for (const body of invalidBodies) {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, body))
      await expect(getSystemSettings()).rejects.toBeInstanceOf(InvalidSystemSettingsResponseError)
      fetchMock.mockResolvedValueOnce(jsonResponse(200, body))
      await expect(updateSystemSettings({ timeZone: 'Asia/Tokyo' })).rejects.toBeInstanceOf(
        InvalidSystemSettingsResponseError,
      )
    }
  })

  it('parses valid fixed-offset and IANA settings and rejects malformed shapes', () => {
    expect(parseSystemSettingsDto({ timeZone: { kind: 'iana', name: 'Asia/Shanghai' } })).toEqual({
      timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
    })
    expect(
      parseSystemSettingsDto({ timeZone: { kind: 'fixed-offset', offsetMinutes: 0 } }),
    ).toEqual({ timeZone: { kind: 'fixed-offset', offsetMinutes: 0 } })
    // 合法结构但当前浏览器可能不认识的名称留给设置页提示重选。
    expect(parseSystemSettingsDto({ timeZone: { kind: 'iana', name: 'Mars/Olympus' } })).toEqual({
      timeZone: { kind: 'iana', name: 'Mars/Olympus' },
    })
    // 当前运行时认识的 UTC 别名按契约规范化。
    expect(parseSystemSettingsDto({ timeZone: { kind: 'iana', name: 'Etc/UTC' } })).toEqual({
      timeZone: { kind: 'iana', name: 'UTC' },
    })
    expect(parseSystemSettingsDto({ timeZone: { kind: 'iana', name: 'GMT' } })).toEqual({
      timeZone: { kind: 'iana', name: 'UTC' },
    })
    expect(
      parseSystemSettingsDto({ timeZone: { kind: 'fixed-offset', offsetMinutes: -841 } }),
    ).toBeNull()
    expect(parseSystemSettingsDto('Asia/Shanghai')).toBeNull()
  })

  it('treats non-JSON success responses as invalid system settings responses', async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response('<html>not json</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(getSystemSettings()).rejects.toBeInstanceOf(InvalidSystemSettingsResponseError)
    fetchMock.mockClear()
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } }),
      ),
    )
    await expect(updateSystemSettings({ timeZone: 'UTC' })).rejects.toBeInstanceOf(
      InvalidSystemSettingsResponseError,
    )
  })

  it('PUTs strictly { timeZone: string } and applies the bounded timeout/abort cleanup', async () => {
    vi.useFakeTimers()
    const saved = { timeZone: { kind: 'iana', name: 'Asia/Tokyo' } }
    let internalSignal: AbortSignal | undefined
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      internalSignal = init.signal ?? undefined
      return new Promise<Response>(() => {})
    })
    vi.stubGlobal('fetch', fetchMock)

    const pending = updateSystemSettings({ timeZone: 'Asia/Tokyo' })
    const assertion = expect(pending).rejects.toBeInstanceOf(SystemSettingsRequestTimeoutError)
    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/system-settings')
    expect(init.method).toBe('PUT')
    expect(init.headers).toMatchObject({ 'content-type': 'application/json' })
    const body: unknown = JSON.parse(String(init.body))
    expect(body).toEqual({ timeZone: 'Asia/Tokyo' })
    expect(body).toHaveProperty('timeZone', 'Asia/Tokyo')
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS)
    await assertion
    expect(internalSignal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)

    vi.useRealTimers()
    fetchMock.mockResolvedValueOnce(jsonResponse(200, saved))
    await expect(updateSystemSettings({ timeZone: 'Asia/Tokyo' })).resolves.toEqual(saved)
  })
})
