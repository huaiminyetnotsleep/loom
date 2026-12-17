import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  notifyFavoriteOrderRefreshFailed,
  notifySiteAccountsNotFound,
  notifySiteAccountsSaveFailed,
  notifySiteCreated,
  notifySiteDeleted,
  notifySiteToggled,
  notifySiteToggleFailed,
  notifySiteUpdated,
} from '../site-toast'

const mocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))

beforeEach(() => {
  mocks.success.mockClear()
  mocks.error.mockClear()
})

describe('site toast messages', () => {
  it('reports enabling and disabling as 4 second success toasts', () => {
    notifySiteToggled('V2EX', true)
    expect(mocks.success).toHaveBeenCalledWith('已启用「V2EX」', { duration: 4000 })

    notifySiteToggled('V2EX', false)
    expect(mocks.success).toHaveBeenCalledWith('已停用「V2EX」', { duration: 4000 })
  })

  it('reports a failed toggle as a 6 second error toast with the reason', () => {
    notifySiteToggleFailed('V2EX', true, '网络错误，请重试')
    expect(mocks.error).toHaveBeenCalledWith('启用「V2EX」失败', {
      description: '网络错误，请重试',
      duration: 6000,
    })

    notifySiteToggleFailed('V2EX', false, '该站点名称已存在')
    expect(mocks.error).toHaveBeenCalledWith('停用「V2EX」失败', {
      description: '该站点名称已存在',
      duration: 6000,
    })
  })

  it('reports created, updated and deleted sites as 4 second success toasts', () => {
    notifySiteCreated('Cloudflare')
    expect(mocks.success).toHaveBeenCalledWith('已新建站点「Cloudflare」', { duration: 4000 })

    notifySiteUpdated('Cloudflare')
    expect(mocks.success).toHaveBeenCalledWith('已保存「Cloudflare」的修改', { duration: 4000 })

    notifySiteDeleted('Cloudflare')
    expect(mocks.success).toHaveBeenCalledWith('已删除「Cloudflare」', { duration: 4000 })
  })

  it('reports actually saved or created sites whose account roster failed as 6 second error toasts', () => {
    notifySiteAccountsSaveFailed('created', '所选账号不存在。请编辑这个站点重新选择账号。')
    expect(mocks.error).toHaveBeenCalledWith('站点已创建，但账号没能关联上', {
      description: '所选账号不存在。请编辑这个站点重新选择账号。',
      duration: 6000,
    })

    notifySiteAccountsSaveFailed('updated', '所选账号不存在。请编辑这个站点重新选择账号。')
    expect(mocks.error).toHaveBeenCalledWith('站点信息已保存，但账号没能关联上', {
      description: '所选账号不存在。请编辑这个站点重新选择账号。',
      duration: 6000,
    })
  })

  it('does not claim site fields were saved when only the account roster failed', () => {
    notifySiteAccountsSaveFailed('roster_only', '所选账号不存在。请编辑这个站点重新选择账号。')
    expect(mocks.error).toHaveBeenCalledWith('账号名单保存失败', {
      description: '所选账号不存在。请编辑这个站点重新选择账号。',
      duration: 6000,
    })
  })

  it('reports a missing site on roster 404 without asking to edit that site', () => {
    notifySiteAccountsNotFound()
    expect(mocks.error).toHaveBeenCalledWith(
      '站点已不存在，账号名单未能保存',
      expect.objectContaining({ duration: 6000 }),
    )
    const [, options] = mocks.error.mock.calls[0] as [string, { description?: string }]
    expect(options.description).not.toContain('已保存')
    expect(options.description).not.toContain('请编辑')
  })

  it('reports a saved-but-refresh-failed order as a warning, not a success', () => {
    // 写成功但刷新失败：既不能伪装成功，也不能当作保存失败诱导重复写。
    notifyFavoriteOrderRefreshFailed()
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.error).toHaveBeenCalledWith(
      '顺序已保存，但刷新失败',
      expect.objectContaining({
        description: expect.stringContaining('重试'),
        duration: 6000,
      }),
    )
  })
})
