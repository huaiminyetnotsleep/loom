import { Hono, type MiddlewareHandler } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import { createTaskLogRoutes } from '../../src/modules/task-logs/routes.js'
import { applyFixtureMigrations, sqliteFixture, type Fixture } from '../helpers/database.js'

describe('task-log route authentication', () => {
  let fixture: Fixture | undefined

  afterEach(async () => {
    await fixture?.close()
    fixture = undefined
  })

  it('authenticates list and detail exactly once, rejects unauthenticated requests, and ignores similar prefixes', async () => {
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

    const request = (path: string, authenticated = false) =>
      app.request(path, authenticated ? { headers: { authorization: 'Bearer ok' } } : undefined)

    authCalls = 0
    let response = await request('/api/task-logs')
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'unauthorized' })
    expect(authCalls).toBe(1)

    authCalls = 0
    response = await request('/api/task-logs', true)
    expect(response.status).toBe(200)
    expect(authCalls).toBe(1)

    authCalls = 0
    response = await request('/api/task-logs/1')
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'unauthorized' })
    expect(authCalls).toBe(1)

    authCalls = 0
    response = await request('/api/task-logs/1', true)
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found' })
    expect(authCalls).toBe(1)

    for (const similarPath of [
      '/api/task-logs-other',
      '/api/task-logs-other/1',
      '/api/task-logsx',
      '/api/task-logsx/1',
    ]) {
      authCalls = 0
      response = await request(similarPath)
      expect(response.status).toBe(404)
      expect(authCalls).toBe(0)
      response = await request(similarPath, true)
      expect(response.status).toBe(404)
      expect(authCalls).toBe(0)
    }
  })
})
