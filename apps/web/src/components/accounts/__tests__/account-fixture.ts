import type { AccountRow } from '@/api'

/**
 * 测试通用的账号行：多数用例以这份最小值为底，再用 overrides 覆盖差异字段，
 * 避免 10 份逐字复制的 fixture 各自漂移。
 */
export function makeAccount(overrides: Partial<AccountRow> = {}): AccountRow {
  return {
    id: 1,
    name: 'GitHub 工作号',
    identifier: '007-Dev@example.com',
    email: null,
    tags: [],
    site_ids: [],
    sites: [],
    password_location: null,
    notes: null,
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}
