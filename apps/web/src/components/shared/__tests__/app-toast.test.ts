import { beforeEach, describe, expect, it, vi } from 'vitest'
import { notifyError, notifySuccess } from '../app-toast'

const mocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))

beforeEach(() => {
  mocks.success.mockClear()
  mocks.error.mockClear()
})

describe('app toast policy', () => {
  it('shows success messages as 4 second success toasts', () => {
    notifySuccess('已保存')

    expect(mocks.success).toHaveBeenCalledWith('已保存', { duration: 4000 })
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it('shows failures as 6 second error toasts with the reason', () => {
    notifyError('保存失败', '网络错误，请重试')

    expect(mocks.error).toHaveBeenCalledWith('保存失败', {
      duration: 6000,
      description: '网络错误，请重试',
    })
    expect(mocks.success).not.toHaveBeenCalled()
  })
})
