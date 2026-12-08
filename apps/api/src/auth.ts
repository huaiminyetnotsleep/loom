import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { z } from 'zod'
import { auth, type AuthDatabase } from '../../../packages/database/src/auth.js'
import {
  PASSWORD_MIN_LENGTH,
  SESSION_DAYS,
  clearedSessionCookie,
  hashPassword,
  isoPlusDays,
  newSessionToken,
  readSessionToken,
  sessionCookie,
  sha256Hex,
  verifyPassword,
} from '../../../packages/contracts/src/auth.js'

const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `密码至少 ${PASSWORD_MIN_LENGTH} 个字符`)
  .max(256)

export const authSetupSchema = z.object({ password: passwordSchema })
export const authLoginSchema = z.object({ password: z.string().min(1).max(256) })

export interface AuthOptions {
  /** Must be true behind HTTPS. Disabled only for local HTTP validation. */
  secureCookies: boolean
  now?: () => Date
}

export interface AuthState {
  isSetup: boolean
  isAuthenticated: boolean
}

const parseJson = async (c: Context): Promise<unknown> => {
  try {
    return await c.req.json()
  } catch {
    return null
  }
}

export function createAuth(db: AuthDatabase, options: AuthOptions) {
  const repo = auth(db)
  const now = options.now ?? (() => new Date())
  const secure = options.secureCookies

  const isAuthenticated = async (c: Context): Promise<boolean> => {
    const token = readSessionToken(c.req.header('cookie'))
    if (!token) return false
    return repo.findSession(await sha256Hex(token), now().toISOString())
  }

  const routes = new Hono()

  routes.get('/api/auth/state', async (c) => {
    const isSetup = (await repo.getUser()) !== null
    return c.json({ isSetup, isAuthenticated: await isAuthenticated(c) } satisfies AuthState)
  })

  // Sets the single user's password. Only allowed while no password exists.
  routes.post('/api/auth/setup', async (c) => {
    if (await repo.getUser()) return c.json({ error: 'already_setup' }, 409)
    const parsed = authSetupSchema.safeParse(await parseJson(c))
    if (!parsed.success) return c.json({ error: 'invalid_input' }, 400)
    const user = await hashPassword(parsed.data.password)
    await repo.setUser(
      {
        password_salt: user.salt,
        password_hash: user.hash,
        password_iterations: user.iterations,
      },
      now().toISOString(),
    )
    // Setup doubles as the first login so the initializer lands in the app directly.
    const token = newSessionToken()
    const expiresAt = isoPlusDays(SESSION_DAYS)
    await repo.createSession(await sha256Hex(token), expiresAt)
    c.header('set-cookie', sessionCookie(token, expiresAt, secure))
    return c.json({ ok: true }, 201)
  })

  routes.post('/api/auth/login', async (c) => {
    const parsed = authLoginSchema.safeParse(await parseJson(c))
    if (!parsed.success) return c.json({ error: 'invalid_input' }, 400)
    const user = await repo.getUser()
    if (!user) return c.json({ error: 'not_setup' }, 409)
    const current = now()
    if (await repo.isLockedOut(current)) return c.json({ error: 'locked_out' }, 429)

    const valid = await verifyPassword(parsed.data.password, {
      salt: user.password_salt,
      hash: user.password_hash,
      iterations: user.password_iterations,
    })
    if (!valid) {
      await repo.recordLoginFailure(current)
      return c.json({ error: 'invalid_credentials' }, 401)
    }
    await repo.clearLoginFailures()
    const token = newSessionToken()
    const expiresAt = isoPlusDays(SESSION_DAYS)
    await repo.createSession(await sha256Hex(token), expiresAt)
    c.header('set-cookie', sessionCookie(token, expiresAt, secure))
    return c.json({ ok: true })
  })

  routes.post('/api/auth/logout', async (c) => {
    const token = readSessionToken(c.req.header('cookie'))
    if (token) await repo.deleteSession(await sha256Hex(token))
    c.header('set-cookie', clearedSessionCookie(secure))
    return c.json({ ok: true })
  })

  // Every non-auth API route requires a valid session.
  const requireAuth: MiddlewareHandler = async (c, next) => {
    if (!(await isAuthenticated(c))) return c.json({ error: 'unauthorized' }, 401)
    await next()
  }

  return { routes, requireAuth }
}
