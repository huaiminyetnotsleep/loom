import { ApiError } from '@/api/client'
import { describe, expect, it } from 'vitest'
import {
  describeFavoriteOrderError,
  describeSiteAccountsSaveError,
  describeSiteAuxErrorTitle,
  describeSiteBatchDeleteError,
  describeSiteError,
} from '../site-errors'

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

describe('describeSiteAccountsSaveError', () => {
  it('uses the API details reason and appends the edit-site guidance', () => {
    const detail = {
      path: 'account_ids',
      message: '账号「工作号」已关联 100 个站点，无法再添加',
    }
    const reason = describeSiteAccountsSaveError(new ApiError(400, 'invalid_input', [detail]))

    expect(reason).toContain(detail.message)
    expect(reason).toContain('请编辑这个站点重新选择账号')
  })

  it('joins distinct detail messages once and still appends the guidance', () => {
    const reason = describeSiteAccountsSaveError(
      new ApiError(400, 'invalid_input', [
        { path: 'account_ids', message: '所选账号不存在' },
        { path: 'account_ids', message: '所选账号不存在' },
        { path: 'account_ids', message: '部分账号未能按名单设置，请重试' },
      ]),
    )

    expect(reason.match(/所选账号不存在/g)).toHaveLength(1)
    expect(reason).toContain('部分账号未能按名单设置，请重试')
    expect(reason).toContain('请编辑这个站点重新选择账号')
  })

  it('falls back to the existing error wording for non-404 failures when there are no details', () => {
    const server = describeSiteAccountsSaveError(new ApiError(500, 'internal_error'))
    expect(server).toContain('保存账号失败（internal_error）')
    expect(server).toContain('请编辑这个站点重新选择账号')

    const network = describeSiteAccountsSaveError(new TypeError('fetch failed'))
    expect(network).toContain('网络错误，请重试')
    expect(network).toContain('请编辑这个站点重新选择账号')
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

describe('describeSiteAuxErrorTitle', () => {
  it('returns null when neither categories nor favorites failed', () => {
    expect(
      describeSiteAuxErrorTitle({
        categoriesFailed: false,
        favoritesFailed: false,
        favoritesRefreshFailed: false,
      }),
    ).toBeNull()
  })

  it('describes each failed auxiliary item and merges both failures', () => {
    expect(
      describeSiteAuxErrorTitle({
        categoriesFailed: true,
        favoritesFailed: false,
        favoritesRefreshFailed: false,
      }),
    ).toBe('分类筛选加载失败。')
    expect(
      describeSiteAuxErrorTitle({
        categoriesFailed: false,
        favoritesFailed: true,
        favoritesRefreshFailed: false,
      }),
    ).toBe('常用站点加载失败。')
    expect(
      describeSiteAuxErrorTitle({
        categoriesFailed: true,
        favoritesFailed: true,
        favoritesRefreshFailed: false,
      }),
    ).toBe('分类筛选与常用站点加载失败。')
  })

  it('preserves the saved-but-refresh-failed wording alone and alongside categories', () => {
    expect(
      describeSiteAuxErrorTitle({
        categoriesFailed: false,
        favoritesFailed: true,
        favoritesRefreshFailed: true,
      }),
    ).toBe('常用站点顺序已保存，但刷新失败。')
    const combined = describeSiteAuxErrorTitle({
      categoriesFailed: true,
      favoritesFailed: true,
      favoritesRefreshFailed: true,
    })
    expect(combined).toContain('分类筛选加载失败')
    expect(combined).toContain('常用站点顺序已保存，但刷新失败')
  })
})

describe('describeSiteBatchDeleteError', () => {
  it('guides cancelling the current selection after the conflict refresh', () => {
    const reason = describeSiteBatchDeleteError(new ApiError(409, 'batch_conflict'))
    expect(reason).toContain('已变化')
    // 列表已自动失效刷新：不再引导刷新页面，也不引导盲目重试（必然再 409）。
    expect(reason).toContain('列表已刷新')
    expect(reason).toContain('取消当前勾选')
    expect(reason).toContain('重新选择')
    expect(reason).not.toContain('刷新页面')
  })

  it('uses dedicated wording for an invalid batch list instead of the form wording', () => {
    const reason = describeSiteBatchDeleteError(new ApiError(400, 'invalid_input'))
    expect(reason).toBe('删除列表无效，请刷新后重试')
    expect(reason).not.toContain('名称')
    expect(reason).not.toContain('网站地址')
  })

  it('guides reducing the selection when the payload is over the byte budget', () => {
    const reason = describeSiteBatchDeleteError(new ApiError(400, 'batch_too_large'))
    expect(reason).toContain('过多')
    expect(reason).toContain('减少勾选数量后重试')
  })

  it('stays retryable for ordinary failures', () => {
    // 普通失败不引导刷新，确认框保持可重试。
    expect(describeSiteBatchDeleteError(new ApiError(500, 'request_failed'))).toBe(
      '批量删除失败（request_failed）',
    )
    expect(describeSiteBatchDeleteError(new TypeError('fetch failed'))).toBe('网络错误，请重试')
  })
})
