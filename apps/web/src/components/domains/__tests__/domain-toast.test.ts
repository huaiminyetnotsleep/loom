import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  notifyDomainCreated,
  notifyDomainDeleted,
  notifyDomainsBatchDeleted,
  notifyDomainUpdated,
} from '../domain-toast'

const mocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))

beforeEach(() => {
  mocks.success.mockClear()
  mocks.error.mockClear()
})

describe('domain toast messages', () => {
  it('reports created, updated and deleted domains as 4 second success toasts', () => {
    notifyDomainCreated('example.com')
    expect(mocks.success).toHaveBeenCalledWith('已新建域名「example.com」', { duration: 4000 })

    notifyDomainUpdated('example.com')
    expect(mocks.success).toHaveBeenCalledWith('已保存「example.com」的修改', { duration: 4000 })

    notifyDomainDeleted('example.com')
    expect(mocks.success).toHaveBeenCalledWith('已删除「example.com」', { duration: 4000 })
  })

  it('reports how many domains a batch delete removed', () => {
    notifyDomainsBatchDeleted(2)
    expect(mocks.success).toHaveBeenCalledWith('已删除 2 个域名', { duration: 4000 })
  })

  it('never routes success messages through the error toast', () => {
    notifyDomainCreated('example.com')
    notifyDomainUpdated('example.com')
    notifyDomainDeleted('example.com')
    notifyDomainsBatchDeleted(3)

    expect(mocks.error).not.toHaveBeenCalled()
  })
})
