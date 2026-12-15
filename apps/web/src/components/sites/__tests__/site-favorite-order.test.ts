import { describe, expect, it } from 'vitest'
import { SITE_FAVORITE_ORDER_MAX_ITEMS } from '@loom/contracts/sites'
import {
  moveFavoriteId,
  resolveFavoriteDisplayIds,
  resolveFavoriteReorder,
  resolveFavoriteSortState,
  sameFavoriteMembership,
  sameFavoriteOrder,
} from '../site-favorite-order'

describe('resolveFavoriteSortState', () => {
  it('is not sortable while favorites are unknown, empty or a single item', () => {
    expect(resolveFavoriteSortState({ favoriteIds: undefined, displayedCount: 0 })).toEqual({
      status: 'single',
    })
    expect(resolveFavoriteSortState({ favoriteIds: [], displayedCount: 0 })).toEqual({
      status: 'single',
    })
    expect(resolveFavoriteSortState({ favoriteIds: [5], displayedCount: 1 })).toEqual({
      status: 'single',
    })
  })

  it('is sortable when at least two favorites exist and every one is displayed', () => {
    expect(resolveFavoriteSortState({ favoriteIds: [1, 2, 3], displayedCount: 3 })).toEqual({
      status: 'ready',
    })
    expect(resolveFavoriteSortState({ favoriteIds: [1, 2], displayedCount: 2 })).toEqual({
      status: 'ready',
    })
  })

  it('is disabled with a reason when any favorite is hidden by the current filter', () => {
    const state = resolveFavoriteSortState({ favoriteIds: [1, 2, 3], displayedCount: 2 })
    expect(state.status).toBe('hidden')
    if (state.status === 'hidden') expect(state.reason).toContain('筛选')
  })

  it('stays saving for the whole submit-to-calibration window regardless of the set', () => {
    // 保存期间即使收藏集合或筛选同时变化，也保持 saving，不闪回 ready 误开新手势。
    expect(
      resolveFavoriteSortState({ favoriteIds: [1, 2, 3], displayedCount: 3, saving: true }),
    ).toEqual({
      status: 'saving',
    })
    expect(
      resolveFavoriteSortState({ favoriteIds: undefined, displayedCount: 0, saving: true }),
    ).toEqual({
      status: 'saving',
    })
  })

  it('blocks new drags while a favorite toggle is still in flight', () => {
    const state = resolveFavoriteSortState({
      favoriteIds: [1, 2],
      displayedCount: 2,
      toggling: true,
    })
    expect(state.status).toBe('hidden')
    if (state.status === 'hidden') expect(state.reason).toContain('收藏状态更新中')
    // 单项或未知集合时仍按 single：本来就没有手柄。
    expect(
      resolveFavoriteSortState({ favoriteIds: [1], displayedCount: 1, toggling: true }),
    ).toEqual({
      status: 'single',
    })
  })

  it('disables ordering past the contract limit instead of sending a doomed request', () => {
    const atLimit = Array.from({ length: SITE_FAVORITE_ORDER_MAX_ITEMS }, (_, index) => index + 1)
    expect(
      resolveFavoriteSortState({ favoriteIds: atLimit, displayedCount: atLimit.length }),
    ).toEqual({
      status: 'ready',
    })

    const overLimit = [...atLimit, 1001]
    const state = resolveFavoriteSortState({
      favoriteIds: overLimit,
      displayedCount: overLimit.length,
    })
    expect(state.status).toBe('hidden')
    if (state.status === 'hidden') expect(state.reason).toContain('1000')
  })
})

describe('sameFavoriteMembership', () => {
  it('accepts the same set in any order', () => {
    expect(sameFavoriteMembership([1, 2, 3], [3, 1, 2])).toBe(true)
    expect(sameFavoriteMembership([], [])).toBe(true)
  })

  it('rejects additions, removals and different lengths', () => {
    expect(sameFavoriteMembership([1, 2, 3], [1, 2, 4])).toBe(false)
    expect(sameFavoriteMembership([1, 2], [1, 2, 3])).toBe(false)
    expect(sameFavoriteMembership([1, 2, 3], [1, 2])).toBe(false)
  })
})

describe('resolveFavoriteDisplayIds', () => {
  it('shows the optimistic preview only while membership is unchanged', () => {
    expect(resolveFavoriteDisplayIds([2, 1, 3], [1, 2, 3])).toEqual([2, 1, 3])
    expect(resolveFavoriteDisplayIds(null, [1, 2])).toBeUndefined()
    expect(resolveFavoriteDisplayIds([2, 1], undefined)).toBeUndefined()
  })

  it('falls back to the latest server set when the preview went stale mid-save', () => {
    // 保存期间新增了收藏（4）：旧预览没有它，直接展示最新集合与顺序。
    expect(resolveFavoriteDisplayIds([2, 1], [1, 2, 4])).toEqual([1, 2, 4])
    // 保存期间取消了收藏（3）：预览里的 3 不能再以实心星出现。
    expect(resolveFavoriteDisplayIds([1, 2, 3], [1, 2])).toEqual([1, 2])
  })
})

describe('resolveFavoriteReorder', () => {
  const startIds = [1, 2, 3, 4]

  it('commits a cross-row move and reports it as the expected-order guard', () => {
    expect(
      resolveFavoriteReorder({ startIds, currentIds: startIds, activeId: 1, overId: 4 }),
    ).toEqual([2, 3, 4, 1])
    expect(
      resolveFavoriteReorder({ startIds, currentIds: startIds, activeId: 4, overId: 2 }),
    ).toEqual([1, 4, 2, 3])
  })

  it('does not commit when releasing without a valid drop target', () => {
    // 拖出网格释放：碰撞检测不给出落点（overId 为 null），不提交、不发请求。
    expect(
      resolveFavoriteReorder({ startIds, currentIds: startIds, activeId: 1, overId: null }),
    ).toBeNull()
  })

  it('does not commit a drop onto itself while an adjacent drop still counts', () => {
    expect(
      resolveFavoriteReorder({ startIds, currentIds: startIds, activeId: 2, overId: 2 }),
    ).toBeNull()
    // 落到相邻项上是真实的交换，不是 no-op。
    expect(
      resolveFavoriteReorder({ startIds, currentIds: startIds, activeId: 2, overId: 1 }),
    ).toEqual([2, 1, 3, 4])
  })

  it('does not commit when the set or order changed during the drag', () => {
    // 集合变了（新增收藏）：放弃保存。
    expect(
      resolveFavoriteReorder({ startIds, currentIds: [1, 2, 3, 4, 5], activeId: 1, overId: 4 }),
    ).toBeNull()
    // 顺序变了（并发保存后校准）：放弃保存。
    expect(
      resolveFavoriteReorder({ startIds, currentIds: [2, 1, 3, 4], activeId: 1, overId: 4 }),
    ).toBeNull()
  })

  it('does not commit when the drag-start record is missing', () => {
    expect(
      resolveFavoriteReorder({ startIds: null, currentIds: startIds, activeId: 1, overId: 4 }),
    ).toBeNull()
  })

  it('does not commit when an endpoint left the displayed order', () => {
    expect(
      resolveFavoriteReorder({ startIds, currentIds: startIds, activeId: 9, overId: 4 }),
    ).toBeNull()
    expect(
      resolveFavoriteReorder({ startIds, currentIds: startIds, activeId: 1, overId: 9 }),
    ).toBeNull()
  })
})

describe('moveFavoriteId', () => {
  it('moves an item across rows keeping the relative order of the rest', () => {
    expect(moveFavoriteId([1, 2, 3, 4], 1, 4)).toEqual([2, 3, 4, 1])
    expect(moveFavoriteId([1, 2, 3, 4], 4, 2)).toEqual([1, 4, 2, 3])
    expect(moveFavoriteId([3, 1, 2], 1, 3)).toEqual([1, 3, 2])
  })

  it('returns the same order for a no-op drop without touching the source array', () => {
    const ids = [1, 2, 3]
    const next = moveFavoriteId(ids, 2, 2)
    expect(sameFavoriteOrder(next ?? [], ids)).toBe(true)
    expect(ids).toEqual([1, 2, 3])
  })

  it('returns null when either endpoint is missing from the order', () => {
    expect(moveFavoriteId([1, 2, 3], 1, 9)).toBeNull()
    expect(moveFavoriteId([1, 2, 3], 9, 1)).toBeNull()
  })
})

describe('sameFavoriteOrder', () => {
  it('compares element by element and treats different lengths as different', () => {
    expect(sameFavoriteOrder([1, 2, 3], [1, 2, 3])).toBe(true)
    expect(sameFavoriteOrder([1, 2, 3], [3, 2, 1])).toBe(false)
    expect(sameFavoriteOrder([1, 2], [1, 2, 3])).toBe(false)
    expect(sameFavoriteOrder([], [])).toBe(true)
  })
})
