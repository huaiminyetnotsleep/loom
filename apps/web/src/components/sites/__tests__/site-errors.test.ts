import { ApiError } from '@/api/client'
import { describe, expect, it } from 'vitest'
import { describeSiteError } from '../site-errors'

describe('describeSiteError', () => {
  it('uses site-specific wording for duplicate_name', () => {
    expect(describeSiteError(new ApiError(409, 'duplicate_name'), '保存失败')).toBe(
      '该站点名称已存在',
    )
  })

  it('uses site-specific wording for invalid_input', () => {
    expect(describeSiteError(new ApiError(400, 'invalid_input'), '保存失败')).toBe(
      '输入无效，请检查名称和网站地址',
    )
  })

  it('falls back to the global wording for other known error codes', () => {
    expect(describeSiteError(new ApiError(401, 'invalid_credentials'), '保存失败')).toBe('密码错误')
  })

  it('falls back to the prefixed code for unknown error codes', () => {
    expect(describeSiteError(new ApiError(500, 'unexpected'), '保存失败')).toBe(
      '保存失败（unexpected）',
    )
  })

  it('reports a network error without an ApiError', () => {
    expect(describeSiteError(new TypeError('fetch failed'), '保存失败')).toBe('网络错误，请重试')
  })
})
