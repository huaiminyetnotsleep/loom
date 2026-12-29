import { Hono, type MiddlewareHandler } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import { createTaskLogRoutes } from '../src/modules/task-logs/routes.js'
import { applyFixtureMigrations, sqliteFixture, type Fixture } from './helpers/database.js'

describe('manual notification route authentication and caching', () => {
  let fixture: Fixture | undefined

  afterEach(async () => {
    await fixture?.close()
    fixture = undefined
  })

  it('authenticates every manual endpoint exactly once, including trailing slash variants', async () => {
    fixture = await sqliteFixture()
    await applyFixtureMigrations(fixture.db)
    let authCalls = 0
    const requireAuth: MiddlewareHandler = async (c, next) => {
      authCalls += 1
      if (c.req.header('authorization') !== 'Bearer ok') {
        return c.json({ error: 'unauthorized' }, 401)
      }
      await next()
    }
    const app = new Hono()
    app.route('/', createTaskLogRoutes(fixture.db, requireAuth))

    const endpoints: readonly { method: 'GET' | 'POST'; path: string; body?: unknown }[] = [
      { method: 'POST', path: '/api/task-logs/manual/preview', body: {} },
      { method: 'POST', path: '/api/task-logs/manual/preview/', body: {} },
      { method: 'POST', path: '/api/task-logs/manual/execute', body: {} },
      { method: 'POST', path: '/api/task-logs/manual/execute/', body: {} },
      { method: 'GET', path: '/api/task-logs/manual/requests/request-0001' },
      { method: 'GET', path: '/api/task-logs/manual/requests/request-0001/' },
    ]

    for (const endpoint of endpoints) {
      const request = (authenticated: boolean) =>
        app.request(endpoint.path, {
          method: endpoint.method,
          headers: {
            ...(endpoint.body !== undefined ? { 'content-type': 'application/json' } : {}),
            ...(authenticated ? { authorization: 'Bearer ok' } : {}),
          },
          ...(endpoint.body !== undefined ? { body: JSON.stringify(endpoint.body) } : {}),
        })

      authCalls = 0
      let response = await request(false)
      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({ error: 'unauthorized' })
      expect(authCalls).toBe(1)

      authCalls = 0
      response = await request(true)
      expect(authCalls).toBe(1)
      expect(response.status === 400 || response.status === 404).toBe(true)
      expect(response.headers.get('cache-control')).toBe('no-store')
    }

    for (const similarPath of [
      '/api/task-logs-other/manual/preview',
      '/api/task-logsx/manual/preview',
    ]) {
      authCalls = 0
      const response = await app.request(similarPath, { method: 'POST' })
      expect(response.status).toBe(404)
      expect(authCalls).toBe(0)
    }
  })

  it('returns safe validation details and not-found codes for manual lookup and invalid bodies', async () => {
    fixture = await sqliteFixture()
    await applyFixtureMigrations(fixture.db)
    const requireAuth: MiddlewareHandler = async (_c, next) => {
      await next()
    }
    const app = new Hono()
    app.route('/', createTaskLogRoutes(fixture.db, requireAuth))

    const secret = 'secret-token-value-must-not-echo'
    const invalidExecute = await app.request('/api/task-logs/manual/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        task_type: 'manual_notification_test',
        channel_ids: [1],
        request_id: 'request-0001',
        confirm_token: secret,
      }),
    })
    expect(invalidExecute.status).toBe(400)
    expect(invalidExecute.headers.get('cache-control')).toBe('no-store')
    const invalidBody = await invalidExecute.text()
    expect(invalidBody).not.toContain(secret)
    expect(JSON.parse(invalidBody)).toMatchObject({
      error: 'invalid_input',
      details: [{ path: 'confirm_token', message: expect.any(String) }],
    })

    const malformed = await app.request('/api/task-logs/manual/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    })
    expect(malformed.status).toBe(400)
    expect(malformed.headers.get('cache-control')).toBe('no-store')
    expect(await malformed.json()).toMatchObject({ error: 'invalid_input' })

    const extraKey = await app.request('/api/task-logs/manual/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        task_type: 'manual_notification_test',
        channel_ids: [1],
        [secret]: secret,
      }),
    })
    expect(extraKey.status).toBe(400)
    const extraText = await extraKey.text()
    expect(extraText).not.toContain(secret)
    expect(JSON.parse(extraText)).toMatchObject({ error: 'invalid_input' })

    const invalidLookup = await app.request('/api/task-logs/manual/requests/short')
    expect(invalidLookup.status).toBe(400)
    expect(invalidLookup.headers.get('cache-control')).toBe('no-store')
    expect(await invalidLookup.json()).toMatchObject({
      error: 'invalid_input',
      details: [{ path: 'request_id' }],
    })

    const missingLookup = await app.request('/api/task-logs/manual/requests/request-unknown-0001')
    expect(missingLookup.status).toBe(404)
    expect(missingLookup.headers.get('cache-control')).toBe('no-store')
    expect(await missingLookup.json()).toEqual({ error: 'not_found' })
  })
})
