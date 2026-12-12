import type { AccountInput, AccountPatch, AccountRecord } from '@loom/contracts/accounts'
import type { Database, SqlValue } from './domains.js'
import { asciiLower, escapeLike, paginatedSelectSql, parseTags } from './sql.js'

interface AccountListFilters {
  search?: string
  tag?: string
  active?: boolean
  offset: number
  limit: number
}

type AccountRaw = Omit<AccountRecord, 'tags' | 'is_active'> & { tags: string; is_active: number }
type AccountPageRow = Omit<AccountRaw, 'id'> & { id: number | null; total: number }

const toAccount = (row: AccountRaw): AccountRecord => ({
  id: row.id,
  name: row.name,
  identifier: row.identifier,
  email: row.email,
  tags: parseTags(row.tags),
  password_location: row.password_location,
  notes: row.notes,
  is_active: row.is_active === 1,
  created_at: row.created_at,
  updated_at: row.updated_at,
})

export function accounts(db: Database) {
  return {
    async create(input: AccountInput, now: string) {
      const [row] = await db.all<AccountRaw>(
        `INSERT INTO accounts (name, identifier, email, tags, password_location, notes, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
        [
          input.name,
          input.identifier,
          input.email,
          JSON.stringify(input.tags),
          input.password_location,
          input.notes,
          input.is_active ? 1 : 0,
          now,
          now,
        ],
      )
      return toAccount(row)
    },

    async listPage(filters: AccountListFilters) {
      const conditions: string[] = []
      const parameters: SqlValue[] = []
      if (filters.search) {
        const pattern = `%${escapeLike(asciiLower(filters.search))}%`
        conditions.push(
          "(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(identifier) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\' OR LOWER(notes) LIKE ? ESCAPE '\\')",
        )
        parameters.push(pattern, pattern, pattern, pattern)
      }
      if (filters.tag) {
        conditions.push('EXISTS (SELECT 1 FROM json_each(accounts.tags) AS je WHERE je.value = ?)')
        parameters.push(filters.tag)
      }
      if (filters.active !== undefined) {
        conditions.push('is_active = ?')
        parameters.push(filters.active ? 1 : 0)
      }
      const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''
      const rows = await db.all<AccountPageRow>(
        paginatedSelectSql('accounts', where, 'created_at DESC, id DESC'),
        [...parameters, filters.limit, filters.offset],
      )
      const page = rows.filter((row): row is AccountPageRow & { id: number } => row.id !== null)
      return { accounts: page.map(toAccount), total: rows[0]?.total ?? 0 }
    },

    async tagCounts() {
      return db.all<{ name: string; count: number }>(
        'SELECT je.value AS name, COUNT(*) AS count FROM accounts AS a, json_each(a.tags) AS je GROUP BY je.value ORDER BY je.value',
      )
    },

    // 仅更新明确提供的列，避免切换启停时覆盖并发编辑；列名只来自固定白名单。
    async update(id: number, input: AccountPatch, now: string) {
      const assignments = ['updated_at = ?']
      const parameters: SqlValue[] = [now]
      for (const key of [
        'name',
        'identifier',
        'email',
        'tags',
        'password_location',
        'notes',
        'is_active',
      ] as const) {
        const value = input[key]
        if (value === undefined) continue
        assignments.push(`${key} = ?`)
        parameters.push(
          Array.isArray(value)
            ? JSON.stringify(value)
            : typeof value === 'boolean'
              ? Number(value)
              : value,
        )
      }
      const [row] = await db.all<AccountRaw>(
        `UPDATE accounts SET ${assignments.join(', ')} WHERE id = ? RETURNING *`,
        [...parameters, id],
      )
      return row ? toAccount(row) : null
    },

    async delete(id: number) {
      const rows = await db.all<{ id: number }>('DELETE FROM accounts WHERE id = ? RETURNING id', [
        id,
      ])
      return rows.length > 0
    },
  }
}
