import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountRow } from '@/api'
import { notifyAccountCreated, notifyAccountUpdated } from '../account-toast'

const mocks = vi.hoisted(() => ({
  success: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: mocks.success } }))

const named: AccountRow = {
  id: 1,
  name: 'GitHub 工作号',
  identifier: '007-Dev',
  email: null,
  tags: [],
  password_location: null,
  notes: null,
  is_active: true,
  created_at: '2026-12-12T00:00:00.000Z',
  updated_at: '2026-12-12T00:00:00.000Z',
}

beforeEach(() => {
  mocks.success.mockClear()
})

describe('account toast messages', () => {
  it('uses the display name for created and updated accounts', () => {
    notifyAccountCreated(named)
    expect(mocks.success).toHaveBeenCalledWith('已新建账号「GitHub 工作号」', { duration: 4000 })

    notifyAccountUpdated(named)
    expect(mocks.success).toHaveBeenCalledWith('已保存「GitHub 工作号」的修改', { duration: 4000 })
  })

  it('falls back to the identifier when the name is missing or identical', () => {
    notifyAccountCreated({ ...named, name: null })
    expect(mocks.success).toHaveBeenCalledWith('已新建账号「007-Dev」', { duration: 4000 })

    notifyAccountUpdated({ ...named, name: '007-Dev' })
    expect(mocks.success).toHaveBeenCalledWith('已保存「007-Dev」的修改', { duration: 4000 })
  })
})
