import { ApiError } from '@/api/client'
import { describe, expect, it } from 'vitest'
import { describeAccountError } from '../account-errors'

describe('describeAccountError', () => {
  it('uses account-specific wording for invalid_input', () => {
    expect(describeAccountError(new ApiError(400, 'invalid_input'), '保存失败')).toBe(
      '输入无效，请检查填写内容',
    )
  })

  it('uses account-specific wording for not_found', () => {
    expect(describeAccountError(new ApiError(404, 'not_found'), '保存失败')).toBe(
      '该账号不存在或已被删除',
    )
  })

  it('falls back to the global wording for other known error codes', () => {
    expect(describeAccountError(new ApiError(401, 'invalid_credentials'), '保存失败')).toBe(
      '密码错误',
    )
  })

  it('falls back to the prefixed code for unknown error codes', () => {
    expect(describeAccountError(new ApiError(500, 'unexpected'), '保存失败')).toBe(
      '保存失败（unexpected）',
    )
  })

  it('reports a network error without an ApiError', () => {
    expect(describeAccountError(new TypeError('fetch failed'), '保存失败')).toBe('网络错误，请重试')
  })
})
