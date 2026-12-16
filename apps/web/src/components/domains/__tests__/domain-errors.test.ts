import { ApiError } from '@/api/client'
import { describe, expect, it } from 'vitest'
import { describeDomainBatchDeleteError, describeDomainError } from '../domain-errors'

describe('describeDomainError', () => {
  it('uses domain-specific wording for duplicate_name and invalid_input', () => {
    expect(describeDomainError(new ApiError(409, 'duplicate_name'), '保存失败')).toBe(
      '该域名已存在',
    )
    expect(describeDomainError(new ApiError(400, 'invalid_input'), '保存失败')).toBe(
      '输入无效，请检查域名与日期格式',
    )
  })

  it('falls back to the prefixed code for unknown error codes', () => {
    expect(describeDomainError(new ApiError(404, 'not_found'), '删除失败')).toBe(
      '删除失败（not_found）',
    )
  })
})

describe('describeDomainBatchDeleteError', () => {
  it('guides cancelling the current selection after the conflict refresh', () => {
    const reason = describeDomainBatchDeleteError(new ApiError(409, 'batch_conflict'))
    expect(reason).toContain('已变化')
    // 列表已自动失效刷新：不再引导刷新页面，也不引导盲目重试（必然再 409）。
    expect(reason).toContain('列表已刷新')
    expect(reason).toContain('取消当前勾选')
    expect(reason).toContain('重新选择')
    expect(reason).not.toContain('刷新页面')
  })

  it('uses dedicated wording for an invalid batch list instead of the form wording', () => {
    const reason = describeDomainBatchDeleteError(new ApiError(400, 'invalid_input'))
    expect(reason).toBe('删除列表无效，请刷新后重试')
    expect(reason).not.toContain('域名与日期')
  })

  it('stays retryable for ordinary failures', () => {
    // 普通失败不引导刷新，确认框保持可重试。
    expect(describeDomainBatchDeleteError(new ApiError(500, 'request_failed'))).toBe(
      '批量删除失败（request_failed）',
    )
    expect(describeDomainBatchDeleteError(new TypeError('fetch failed'))).toBe('网络错误，请重试')
  })
})
