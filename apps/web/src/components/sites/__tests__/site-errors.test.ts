import { ApiError } from '@/api/client'
import { describe, expect, it } from 'vitest'
import { describeFavoriteOrderError, describeSiteError } from '../site-errors'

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

describe('describeFavoriteOrderError', () => {
  it('does not reuse the name/url form wording for invalid_input', () => {
    const reason = describeFavoriteOrderError(new ApiError(400, 'invalid_input'))
    expect(reason).not.toContain('名称')
    expect(reason).not.toContain('网站地址')
    expect(reason).toContain('排序')
  })

  it('falls back to the shared wording for other known error codes', () => {
    expect(describeFavoriteOrderError(new ApiError(401, 'invalid_credentials'))).toBe('密码错误')
    expect(describeFavoriteOrderError(new ApiError(404, 'not_found'))).toBe(
      '保存常用站点顺序失败（not_found）',
    )
  })

  it('reports a network error like the shared helper', () => {
    expect(describeFavoriteOrderError(new TypeError('fetch failed'))).toBe('网络错误，请重试')
  })
})
