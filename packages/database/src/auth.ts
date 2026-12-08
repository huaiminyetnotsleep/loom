import type { SqlValue } from './domains.js'

// Shared SQL surface reused by the auth repository.
export interface AuthDatabase {
  run(sql: string, parameters?: SqlValue[]): Promise<unknown>
  all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]>
  // Executes every statement atomically; rolls back all of them if any fails.
  transaction?<T>(work: () => Promise<T>): Promise<T>
}

export interface UserRow {
  password_salt: string
  password_hash: string
  password_iterations: number
}

export interface SessionRow {
  token_hash: string
  expires_at: string
}

export interface LoginAttemptRow {
  failure_count: number
  window_started_at: string
}

export const LOGIN_MAX_FAILURES = 5
export const LOGIN_WINDOW_MS = 15 * 60 * 1000
export const LOGIN_KEY = 1

export function auth(db: AuthDatabase) {
  return {
    async getUser(): Promise<UserRow | null> {
      return (
        (
          await db.all<UserRow>(
            'SELECT password_salt, password_hash, password_iterations FROM app_user WHERE id = 1',
          )
        )[0] ?? null
      )
    },

    async setUser(user: UserRow, now: string): Promise<void> {
      await db.run(
        'INSERT INTO app_user (id, password_salt, password_hash, password_iterations, created_at) VALUES (1, ?, ?, ?, ?)',
        [user.password_salt, user.password_hash, user.password_iterations, now],
      )
    },

    // Returns true when the caller is currently locked out.
    async isLockedOut(now: Date): Promise<boolean> {
      const row = (
        await db.all<LoginAttemptRow>(
          'SELECT failure_count, window_started_at FROM login_attempt WHERE id = ?',
          [LOGIN_KEY],
        )
      )[0]
      if (!row) return false
      const windowAge = now.getTime() - new Date(row.window_started_at).getTime()
      return row.failure_count >= LOGIN_MAX_FAILURES && windowAge < LOGIN_WINDOW_MS
    },

    async recordLoginFailure(now: Date): Promise<void> {
      const iso = now.toISOString()
      const row = (
        await db.all<LoginAttemptRow>(
          'SELECT failure_count, window_started_at FROM login_attempt WHERE id = ?',
          [LOGIN_KEY],
        )
      )[0]
      const expired =
        !row || now.getTime() - new Date(row.window_started_at).getTime() >= LOGIN_WINDOW_MS
      const nextCount = expired ? 1 : row.failure_count + 1
      if (row) {
        await db.run(
          'UPDATE login_attempt SET failure_count = ?, window_started_at = ? WHERE id = ?',
          [nextCount, expired ? iso : row.window_started_at, LOGIN_KEY],
        )
      } else {
        await db.run(
          'INSERT INTO login_attempt (id, failure_count, window_started_at) VALUES (?, ?, ?)',
          [LOGIN_KEY, nextCount, iso],
        )
      }
    },

    async clearLoginFailures(): Promise<void> {
      await db.run('DELETE FROM login_attempt WHERE id = ?', [LOGIN_KEY])
    },

    async createSession(tokenHash: string, expiresAt: string): Promise<void> {
      await db.run('INSERT INTO auth_session (token_hash, expires_at) VALUES (?, ?)', [
        tokenHash,
        expiresAt,
      ])
    },

    async findSession(tokenHash: string, now: string): Promise<boolean> {
      // Expired rows are pruned opportunistically so the table cannot grow without bound.
      await db.run('DELETE FROM auth_session WHERE expires_at <= ?', [now])
      const rows = await db.all(
        'SELECT token_hash FROM auth_session WHERE token_hash = ? AND expires_at > ?',
        [tokenHash, now],
      )
      return rows.length > 0
    },

    async deleteSession(tokenHash: string): Promise<void> {
      await db.run('DELETE FROM auth_session WHERE token_hash = ?', [tokenHash])
    },

    async deleteAllSessions(): Promise<void> {
      await db.run('DELETE FROM auth_session')
    },
  }
}
