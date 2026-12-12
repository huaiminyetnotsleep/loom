import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountRow } from '@/api'
import {
  notifyAccountCopied,
  notifyAccountCopyFailed,
  notifyAccountCreated,
  notifyAccountDeleted,
  notifyAccountToggleFailed,
  notifyAccountToggled,
  notifyAccountUpdated,
} from '../account-toast'

const mocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))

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
  mocks.error.mockClear()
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

  it('announces deleted accounts with the display label', () => {
    notifyAccountDeleted(named)
    expect(mocks.success).toHaveBeenCalledWith('已删除账号「GitHub 工作号」', { duration: 4000 })

    notifyAccountDeleted({ ...named, name: null })
    expect(mocks.success).toHaveBeenCalledWith('已删除账号「007-Dev」', { duration: 4000 })
  })

  it('announces toggles with the resulting state', () => {
    notifyAccountToggled(named, false)
    expect(mocks.success).toHaveBeenCalledWith('已停用「GitHub 工作号」', { duration: 4000 })

    notifyAccountToggled({ ...named, name: null }, true)
    expect(mocks.success).toHaveBeenCalledWith('已启用「007-Dev」', { duration: 4000 })
  })

  it('reports toggle failures with the attempted state and the reason', () => {
    notifyAccountToggleFailed(named, true, '网络错误，请重试')
    expect(mocks.error).toHaveBeenCalledWith('启用「GitHub 工作号」失败', {
      description: '网络错误，请重试',
      duration: 6000,
    })

    notifyAccountToggleFailed({ ...named, name: '007-Dev' }, false, '请求超时')
    expect(mocks.error).toHaveBeenCalledWith('停用「007-Dev」失败', {
      description: '请求超时',
      duration: 6000,
    })
  })

  it('announces the copied field on success', () => {
    notifyAccountCopied('identifier')
    expect(mocks.success).toHaveBeenCalledWith('已复制登录账号', { duration: 4000 })

    notifyAccountCopied('email')
    expect(mocks.success).toHaveBeenCalledWith('已复制绑定邮箱', { duration: 4000 })
  })

  it('reports copy failures with a retry hint', () => {
    notifyAccountCopyFailed()
    expect(mocks.error).toHaveBeenCalledWith('复制失败', {
      description: '剪贴板不可用，请重试',
      duration: 6000,
    })
  })
})
