import { ApiError } from '@/api/client'
import { describe, expect, it } from 'vitest'
import {
  describeDomainBatchDeleteError,
  describeDomainError,
  splitDomainSaveError,
  withoutGroupLinkErrors,
} from '../domain-errors'

describe('describeDomainError', () => {
  it('uses domain-specific wording for duplicate_name and generic invalid_input', () => {
    expect(describeDomainError(new ApiError(409, 'duplicate_name'), '保存失败')).toBe(
      '该域名已存在',
    )
    expect(describeDomainError(new ApiError(400, 'invalid_input'), '保存失败')).toBe(
      '输入无效，请检查填写内容',
    )
  })

  it('falls back to the prefixed code for unknown error codes', () => {
    expect(describeDomainError(new ApiError(404, 'not_found'), '删除失败')).toBe(
      '删除失败（not_found）',
    )
  })

  it.each([
    ['system_timezone_corrupted', '系统时区设置已损坏，请前往系统设置重新选择时区并保存'],
    ['system_timezone_unavailable', '系统时区暂时不可用，请稍后重试'],
  ])('maps %s to actionable Chinese guidance without leaking the raw code', (code, expected) => {
    // 后端这些业务错误实际返回 500；文案只由稳定错误码决定，与状态码无关。
    const message = describeDomainError(new ApiError(500, code), '保存失败')
    expect(message).toBe(expected)
    expect(message).not.toContain(code)
    expect(message).not.toContain('保存失败')
    expect(describeDomainError(new ApiError(409, code), '保存失败')).toBe(expected)
  })
})

describe('splitDomainSaveError', () => {
  it('routes link-field details to the dropdowns and clears the form message', () => {
    const error = new ApiError(400, 'invalid_input', [
      { path: 'dns_site_id', message: '所选站点不存在' },
    ])
    expect(splitDomainSaveError(error, '保存失败')).toEqual({
      link: { dns_site_id: '所选站点不存在' },
      fee: {},
      message: null,
    })
  })

  it('maps all four link fields, keeping the first details entry per path', () => {
    const error = new ApiError(400, 'invalid_input', [
      { path: 'registrar_site_id', message: '所选站点不存在' },
      { path: 'registrar_account_id', message: '所选账号不存在' },
      { path: 'dns_site_id', message: '所选站点不存在' },
      { path: 'dns_account_id', message: '请先选择站点' },
      { path: 'dns_account_id', message: '第二条不计' },
    ])
    expect(splitDomainSaveError(error, '保存失败')).toEqual({
      link: {
        registrar_site_id: '所选站点不存在',
        registrar_account_id: '所选账号不存在',
        dns_site_id: '所选站点不存在',
        dns_account_id: '请先选择站点',
      },
      fee: {},
      message: null,
    })
  })

  it('routes amount and currency details to their purchase or renewal group', () => {
    const error = new ApiError(400, 'invalid_input', [
      { path: 'purchase_amount', message: '购买金额超出范围' },
      { path: 'purchase_currency', message: '第二条购买不计' },
      { path: 'renewal_currency', message: '不支持的币种' },
      { path: 'renewal_amount', message: '第二条续费不计' },
      { path: 'registrar_site_id', message: '所选站点不存在' },
    ])
    expect(splitDomainSaveError(error, '保存失败')).toEqual({
      link: { registrar_site_id: '所选站点不存在' },
      fee: { purchase: '购买金额超出范围', renewal: '不支持的币种' },
      message: null,
    })
  })

  it('keeps is_free and other unmapped paths on the form-level message', () => {
    expect(
      splitDomainSaveError(
        new ApiError(400, 'invalid_input', [{ path: 'is_free', message: '免费状态无效' }]),
        '保存失败',
      ),
    ).toEqual({ link: {}, fee: {}, message: '输入无效，请检查填写内容' })
  })

  it('keeps time zone save failures on the form-level message', () => {
    expect(
      splitDomainSaveError(new ApiError(500, 'system_timezone_corrupted'), '保存失败'),
    ).toEqual({
      link: {},
      fee: {},
      message: '系统时区设置已损坏，请前往系统设置重新选择时区并保存',
    })
    expect(
      splitDomainSaveError(new ApiError(500, 'system_timezone_unavailable'), '保存失败'),
    ).toEqual({
      link: {},
      fee: {},
      message: '系统时区暂时不可用，请稍后重试',
    })
  })

  it('falls back to the existing message rules when details point nowhere', () => {
    // 无 details、details 指向其他字段、非 ApiError：link/fee 为空，文案走整体规则。
    expect(splitDomainSaveError(new ApiError(400, 'invalid_input'), '保存失败')).toEqual({
      link: {},
      fee: {},
      message: '输入无效，请检查填写内容',
    })
    expect(
      splitDomainSaveError(
        new ApiError(400, 'invalid_input', [{ path: 'name', message: '域名格式无效' }]),
        '保存失败',
      ),
    ).toEqual({ link: {}, fee: {}, message: '输入无效，请检查填写内容' })
    expect(splitDomainSaveError(new ApiError(409, 'duplicate_name'), '保存失败')).toEqual({
      link: {},
      fee: {},
      message: '该域名已存在',
    })
    expect(splitDomainSaveError(new TypeError('fetch failed'), '保存失败')).toEqual({
      link: {},
      fee: {},
      message: '网络错误，请重试',
    })
    expect(splitDomainSaveError(null, '保存失败')).toEqual({
      link: {},
      fee: {},
      message: '网络错误，请重试',
    })
  })
})

describe('withoutGroupLinkErrors', () => {
  const prev = {
    registrar_site_id: '所选站点不存在',
    registrar_account_id: '请先选择站点',
    dns_site_id: '所选站点不存在',
  }

  it('clears only the changed group and keeps the other group intact', () => {
    expect(withoutGroupLinkErrors(prev, 'registrar')).toEqual({
      dns_site_id: '所选站点不存在',
    })
    expect(withoutGroupLinkErrors(prev, 'dns')).toEqual({
      registrar_site_id: '所选站点不存在',
      registrar_account_id: '请先选择站点',
    })
  })

  it('returns the same object when the group has no messages to clear', () => {
    // 该组没有文案可清时原样返回同一引用，避免多余的状态更新。
    const withDnsOnly = { dns_site_id: 'x' }
    expect(withoutGroupLinkErrors(withDnsOnly, 'registrar')).toBe(withDnsOnly)
    const empty = {}
    expect(withoutGroupLinkErrors(empty, 'dns')).toBe(empty)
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
