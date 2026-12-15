import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  notifyFavoriteOrderRefreshFailed,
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
