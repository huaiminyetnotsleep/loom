import { describe, expect, it } from 'vitest'
import { app } from '../src/app.js'

describe('health check', () => {
  it('reports the API is healthy', async () => {
    const response = await app.request('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok' })
  })
})
