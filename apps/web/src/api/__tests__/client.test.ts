import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, request, setUnauthorizedHandler } from '../client'

/** 替换 global.fetch 的最小桩：返回给定的 Response 或抛出给定错误。 */
function stubFetch(impl: () => Promise<Response>) {
  const fetchMock = vi.fn(impl)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const unauthorized = vi.fn()

afterEach(() => {
  vi.unstubAllGlobals()
  setUnauthorizedHandler(unauthorized)
  unauthorized.mockClear()
})

describe('request error parsing', () => {
  it('keeps the status and error code from a JSON error body', async () => {
    stubFetch(() => Promise.resolve(jsonResponse(400, { error: 'invalid_input' })))

    const error = await request('/api/x').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 400, code: 'invalid_input', details: undefined })
  })

  it('falls back to request_failed when the body is not JSON', async () => {
    stubFetch(() => Promise.resolve(new Response('gateway timeout', { status: 502 })))

    const error = await request('/api/x').catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 502, code: 'request_failed', details: undefined })
  })

  it('carries well-formed details from an invalid_input body', async () => {
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(400, {
          error: 'invalid_input',
          details: [{ path: 'registrar_site_id', message: '所选站点不存在' }],
        }),
      ),
    )

    const error = await request('/api/domains', { method: 'POST', body: '{}' }).catch(
      (e: unknown) => e,
    )
    expect(error).toMatchObject({
      status: 400,
      code: 'invalid_input',
      details: [{ path: 'registrar_site_id', message: '所选站点不存在' }],
    })
  })

  it('drops details entries whose path or message is not a string', async () => {
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(400, {
          error: 'invalid_input',
          details: [
            { path: 'name', message: '域名格式无效' },
            { path: 3, message: '不是字符串路径' },
            { path: 'dns_site_id' },
            'plain string',
            null,
            { path: 'dns_account_id', message: '该账号不属于所选站点' },
          ],
        }),
      ),
    )

    const error = await request('/api/domains').catch((e: unknown) => e)
    expect(error).toMatchObject({
      status: 400,
      code: 'invalid_input',
      details: [
        { path: 'name', message: '域名格式无效' },
        { path: 'dns_account_id', message: '该账号不属于所选站点' },
      ],
    })
  })

  it('omits details when the body has none or a non-array one', async () => {
    const withoutDetails = stubFetch(() =>
      Promise.resolve(jsonResponse(409, { error: 'batch_conflict' })),
    )
    const first = await request('/api/domains/batch-delete', { method: 'POST' }).catch(
      (e: unknown) => e,
    )
    expect(first).toMatchObject({ code: 'batch_conflict', details: undefined })

    withoutDetails.mockImplementation(() =>
      Promise.resolve(jsonResponse(400, { error: 'invalid_input', details: 'oops' })),
    )
    const second = await request('/api/domains').catch((e: unknown) => e)
    expect(second).toMatchObject({ code: 'invalid_input', details: undefined })
  })
})

describe('unauthorized handling', () => {
  it('notifies the session-expired handler on 401 unless the request is auth-exempt', async () => {
    setUnauthorizedHandler(unauthorized)
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse(401, { error: 'unauthorized' })))

    await expect(request('/api/domains')).rejects.toMatchObject({ status: 401 })
    expect(unauthorized).toHaveBeenCalledTimes(1)

    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse(401, { error: 'invalid_credentials' })),
    )
    await expect(
      request('/api/auth/login', { method: 'POST', body: '{}', authExempt: true }),
    ).rejects.toMatchObject({ status: 401 })
    expect(unauthorized).toHaveBeenCalledTimes(1)
  })
})

describe('successful responses', () => {
  it('returns the parsed JSON body', async () => {
    stubFetch(() => Promise.resolve(jsonResponse(200, { sites: [] })))
    await expect(request('/api/domain-sites')).resolves.toEqual({ sites: [] })
  })

  it('resolves with undefined on 204', async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    await expect(request<void>('/api/x', { method: 'DELETE' })).resolves.toBeUndefined()
  })
})
