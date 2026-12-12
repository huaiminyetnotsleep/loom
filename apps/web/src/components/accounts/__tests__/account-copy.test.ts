import { beforeEach, describe, expect, it, vi } from 'vitest'
import { copyAccountValue } from '../account-copy'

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

describe('copyAccountValue', () => {
  it('copies the value as-is and announces the copied field', async () => {
    mocks.copyText.mockResolvedValue(true)

    await copyAccountValue('007-Dev@example.com', 'identifier')
    expect(mocks.copyText).toHaveBeenCalledWith('007-Dev@example.com')
    expect(mocks.success).toHaveBeenCalledWith('已复制登录账号', { duration: 4000 })
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it('distinguishes the email field in the success message', async () => {
    mocks.copyText.mockResolvedValue(true)

    await copyAccountValue('Dev@Example.com', 'email')
    expect(mocks.copyText).toHaveBeenCalledWith('Dev@Example.com')
    expect(mocks.success).toHaveBeenCalledWith('已复制绑定邮箱', { duration: 4000 })
  })

  it('keeps leading zeros and case of the value it was given', async () => {
    mocks.copyText.mockResolvedValue(true)

    await copyAccountValue('00912', 'identifier')
    expect(mocks.copyText).toHaveBeenCalledWith('00912')
  })

  it('reports a failure without a success toast when the clipboard refuses', async () => {
    mocks.copyText.mockResolvedValue(false)

    await copyAccountValue('007-Dev@example.com', 'identifier')
    expect(mocks.error).toHaveBeenCalledWith('复制失败', {
      description: '剪贴板不可用，请重试',
      duration: 6000,
    })
    expect(mocks.success).not.toHaveBeenCalled()
  })

  it('treats a thrown clipboard error as a failure', async () => {
    mocks.copyText.mockRejectedValue(new Error('denied'))

    await expect(copyAccountValue('x@example.com', 'email')).resolves.toBeUndefined()
    expect(mocks.error).toHaveBeenCalledWith('复制失败', {
      description: '剪贴板不可用，请重试',
      duration: 6000,
    })
  })
})
