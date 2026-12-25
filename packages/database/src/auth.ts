import type { SqlValue } from './domains.js'

/**
 * 认证仓储使用的最小 SQL 接口。跨平台事务语义不同，当前所有写操作都设计为
 * 单条语句，不依赖事务。
 */
export interface AuthDatabase {
  run(sql: string, parameters?: SqlValue[]): Promise<unknown>
  all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]>
}

/** `app_user` 表唯一一行的密码凭据。所有值均为十六进制字符串/整数，不含明文密码。 */
export interface UserRow {
  password_salt: string
  password_hash: string
  password_iterations: number
}

/** 每个来源在一个窗口内允许的登录尝试次数（包括成功尝试）。 */
export const LOGIN_MAX_ATTEMPTS = 5
/** 登录限速窗口长度（毫秒）。 */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000

export function auth(db: AuthDatabase) {
  return {
    /** 读取管理员密码凭据；未初始化时返回 null。 */
    async getUser(): Promise<UserRow | null> {
      return (
        (
          await db.all<UserRow>(
            'SELECT password_salt, password_hash, password_iterations FROM app_user WHERE id = 1',
          )
        )[0] ?? null
      )
    },

    /** 写入管理员凭据（仅初始化时调用一次，表约束保证单行）。 */
    async setUser(user: UserRow, now: string): Promise<void> {
      await db.run(
        'INSERT INTO app_user (id, password_salt, password_hash, password_iterations, created_at) VALUES (1, ?, ?, ?, ?)',
        [user.password_salt, user.password_hash, user.password_iterations, now],
      )
    },

    /** 新建会话，入参为令牌的 SHA-256 哈希。 */
    async createSession(tokenHash: string, expiresAt: string): Promise<void> {
      await db.run('INSERT INTO auth_session (token_hash, expires_at) VALUES (?, ?)', [
        tokenHash,
        expiresAt,
      ])
    },

    /** 清理已过期的会话；不会影响验证时对过期时间的检查。 */
    async deleteExpiredSessions(now: string): Promise<void> {
      await db.run('DELETE FROM auth_session WHERE expires_at <= ?', [now])
    },

    /** 校验会话是否有效，不在请求路径执行清理写入。 */
    async findSession(tokenHash: string, now: string): Promise<boolean> {
      const rows = await db.all(
        'SELECT token_hash FROM auth_session WHERE token_hash = ? AND expires_at > ?',
        [tokenHash, now],
      )
      return rows.length > 0
    },

    /** 在验证密码前原子预留一次尝试；固定窗口满额时返回 false。 */
    async consumeLoginAttempt(source: string, now: Date): Promise<boolean> {
      const started = new Date(now.getTime() - LOGIN_WINDOW_MS).toISOString()
      const rows = await db.all<{ attempts: number }>(
        `INSERT INTO login_rate_limit (source_key, attempts, window_started_at)
         VALUES (?, 1, ?)
         ON CONFLICT(source_key) DO UPDATE SET
           attempts = CASE WHEN window_started_at <= ? THEN 1 ELSE attempts + 1 END,
           window_started_at = CASE WHEN window_started_at <= ? THEN excluded.window_started_at ELSE window_started_at END
         WHERE window_started_at <= ? OR attempts < ?
         RETURNING attempts`,
        [source, now.toISOString(), started, started, started, LOGIN_MAX_ATTEMPTS],
      )
      return rows.length === 1
    },

    /**
     * 删除指定会话（登出），保持原有删除行为（过期行也照常删除）；
     * 以 `RETURNING expires_at` 返回被删行的到期时间，行不存在（重复或无效退出）返回 null。
     * 单条语句在 Node SQLite 与 D1 上口径一致，不依赖 `changes`。
     */
    async deleteSession(tokenHash: string): Promise<string | null> {
      const rows = await db.all<{ expires_at: string }>(
        'DELETE FROM auth_session WHERE token_hash = ? RETURNING expires_at',
        [tokenHash],
      )
      return rows[0]?.expires_at ?? null
    },
  }
}
