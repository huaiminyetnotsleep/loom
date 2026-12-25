import { beforeEach, describe, expect, it, vi } from 'vitest'
import { copyToClipboard, notifyCopyResult } from '../copy-and-notify'

const mocks = vi.hoisted(() => ({
  copyText: vi.fn<() => Promise<boolean>>(),
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('@/lib/clipboard', () => ({ copyText: mocks.copyText }))
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))

beforeEach(() => {
  mocks.copyText.mockReset()
  mocks.success.mockClear()
  mocks.error.mockClear()
})

describe('copyToClipboard and notifyCopyResult', () => {
  it('copies the value as-is and announces success with the given message', async () => {
    mocks.copyText.mockResolvedValue(true)

    const copied = await copyToClipboard('007-Dev@example.com')
    notifyCopyResult(copied, '已复制登录账号', '复制失败', '剪贴板不可用，请重试')
    expect(mocks.copyText).toHaveBeenCalledWith('007-Dev@example.com')
    expect(mocks.success).toHaveBeenCalledWith('已复制登录账号', { duration: 4000 })
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it('keeps leading zeros and case of the value it was given', async () => {
    mocks.copyText.mockResolvedValue(true)

    await copyToClipboard('00912')
    expect(mocks.copyText).toHaveBeenCalledWith('00912')
  })

  it('uses the copied message it was given verbatim', () => {
    notifyCopyResult(true, '已复制绑定邮箱', '复制失败', '剪贴板不可用，请重试')
    expect(mocks.success).toHaveBeenCalledWith('已复制绑定邮箱', { duration: 4000 })
  })

  it('reports a failure without a success toast when the clipboard refuses', async () => {
    mocks.copyText.mockResolvedValue(false)

    const copied = await copyToClipboard('x@example.com')
    expect(copied).toBe(false)
    notifyCopyResult(copied, '已复制', '复制失败', '剪贴板不可用，请重试')
    expect(mocks.error).toHaveBeenCalledWith('复制失败', {
      description: '剪贴板不可用，请重试',
      duration: 6000,
    })
    expect(mocks.success).not.toHaveBeenCalled()
  })

  it('treats a thrown clipboard error as a failure', async () => {
    mocks.copyText.mockRejectedValue(new Error('denied'))

    const copied = await copyToClipboard('x@example.com')
    expect(copied).toBe(false)
    notifyCopyResult(copied, '已复制', '复制失败', '剪贴板不可用，请重试')
    expect(mocks.error).toHaveBeenCalledWith('复制失败', {
      description: '剪贴板不可用，请重试',
      duration: 6000,
    })
  })
})
