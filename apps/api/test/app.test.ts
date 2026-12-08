import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'

describe('API without a database', () => {
  const app = createApp()

  it('reports the API is healthy', async () => {
    const response = await app.request('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok' })
  })

  it('returns an API 404 instead of SPA content for unknown API routes', async () => {
    const response = await app.request('/api/not-found')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found' })
  })
})
