import { Hono, type Context } from 'hono'
import type { ZodError } from 'zod'
import { domains, type Database } from '../../../packages/database/src/domains.js'
import { createAuth } from './auth.js'
import {
  EXPORT_VERSION,
  domainCreateSchema,
  domainImportSchema,
  domainPatchSchema,
  toDomainDto,
  todayUtc,
  type DomainDto,
  type DomainExportPayload,
  type DomainRecord,
} from '../../../packages/contracts/src/domains.js'

export interface AppOptions {
  db?: Database
  /** Must be true behind HTTPS; disabled only for local HTTP validation. */
  secureCookies?: boolean
  now?: () => Date
}

export function createApp(options: AppOptions = {}) {
  const app = new Hono()
  const db = options.db

  app.get('/api/health', async (c) => {
    if (!db) return c.json({ status: 'ok' })
    try {
      await domains(db).count()
      return c.json({ status: 'ok', database: 'ok' })
    } catch {
      return c.json({ status: 'error', database: 'error' }, 503)
    }
  })

  if (db) {
    const repo = domains(db)
    const { routes, requireAuth } = createAuth(db, {
      secureCookies: options.secureCookies ?? true,
      now: options.now,
    })
    app.route('/', routes)
    app.use('/api/domains', requireAuth)
    app.use('/api/domains/*', requireAuth)

    const dto = (record: DomainRecord): DomainDto => toDomainDto(record, todayUtc())

    const readJson = async (c: Context): Promise<unknown> => {
      try {
        return await c.req.json()
      } catch {
        return null
      }
    }

    const zodIssues = (error: ZodError) =>
      error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))

    const invalidInput = (c: Context, error: ZodError) =>
      c.json({ error: 'invalid_input', details: zodIssues(error) }, 400)

    app.get('/api/domains/export', async (c) => {
      const rows = await repo.list()
      const payload: DomainExportPayload = {
        version: EXPORT_VERSION,
        exported_at: new Date().toISOString(),
        domains: rows.map(dto),
      }
      return c.json(payload)
    })

    app.post('/api/domains/import', async (c) => {
      const body = await readJson(c)
      const parsed = domainImportSchema.safeParse(body)
      if (!parsed.success) return invalidInput(c, parsed.error)
      let imported = 0
      let updated = 0
      for (const input of parsed.data.domains) {
        const existing = await repo.findByName(input.name)
        if (existing) {
          const notes = input.notes === undefined ? existing.notes : (input.notes ?? null)
          await repo.update(existing.id, input.name, input.expires_on, notes)
          updated += 1
        } else {
          await repo.create({
            name: input.name,
            expires_on: input.expires_on,
            notes: input.notes ?? null,
          })
          imported += 1
        }
      }
      return c.json({ imported, updated })
    })

    app.get('/api/domains', async (c) => {
      const rows = await repo.list()
      return c.json({ domains: rows.map(dto) })
    })

    app.get('/api/domains/:id', async (c) => {
      const id = Number(c.req.param('id'))
      if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'invalid_id' }, 400)
      const row = await repo.get(id)
      if (!row) return c.json({ error: 'not_found' }, 404)
      return c.json(dto(row))
    })

    app.post('/api/domains', async (c) => {
      const body = await readJson(c)
      const parsed = domainCreateSchema.safeParse(body)
      if (!parsed.success) return invalidInput(c, parsed.error)
      const input = parsed.data
      if (await repo.findByName(input.name)) return c.json({ error: 'duplicate_name' }, 409)
      const created = await repo.create(input)
      return c.json(dto(created), 201)
    })

    app.patch('/api/domains/:id', async (c) => {
      const id = Number(c.req.param('id'))
      if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'invalid_id' }, 400)
      const body = await readJson(c)
      const parsed = domainPatchSchema.safeParse(body)
      if (!parsed.success) return invalidInput(c, parsed.error)
      const existing = await repo.get(id)
      if (!existing) return c.json({ error: 'not_found' }, 404)
      const merged = {
        name: parsed.data.name ?? existing.name,
        expires_on: parsed.data.expires_on ?? existing.expires_on,
        notes: parsed.data.notes ?? existing.notes,
      }
      if (merged.name !== existing.name) {
        const conflict = await repo.findByName(merged.name)
        if (conflict && conflict.id !== id) return c.json({ error: 'duplicate_name' }, 409)
      }
      await repo.update(id, merged.name, merged.expires_on, merged.notes)
      return c.json(dto({ ...existing, ...merged }))
    })

    app.delete('/api/domains/:id', async (c) => {
      const id = Number(c.req.param('id'))
      if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'invalid_id' }, 400)
      if (!(await repo.get(id))) return c.json({ error: 'not_found' }, 404)
      await repo.delete(id)
      return c.body(null, 204)
    })
  }

  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))
  return app
}
