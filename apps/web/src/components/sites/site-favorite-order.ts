import { SITE_FAVORITE_ORDER_MAX_ITEMS } from '@loom/contracts/sites'

/**
 * 常用站点拖拽排序的前端规则：何时允许排序、保存期间的展示顺序、拖动落点如何
 * 换算成新顺序。保持纯函数，便于与渲染细节分开测试。
 */

/** 常用分组当前的排序资格；由页面结合收藏缓存与筛选命中结果推导。 */
export type FavoriteSortState =
  | { status: 'ready' }
  | /** 排序保存流程未结束（提交、校准或刷新失败等待重试）：手柄与排序整体暂不可发起新的拖动。 */ {
      status: 'saving'
    }
  | { status: 'single' }
  | { status: 'hidden'; reason: string }

/**
 * 判断常用分组能否排序，按优先级返回第一类不可用状态：
 *
 * 1. `saving`：排序保存流程未结束（含失败后的校准与刷新失败重试期），整体不可
 *    发起新拖动；
 * 2. 收藏数据未知或不足两项：无可排序对象；
 * 3. `toggling`：有星标切换未完成，展示集合还在变化，等缓存校准后再排；
 * 4. 收藏数量超过契约的单次排序上限：请求注定 400，直接禁用并说明原因；
 * 5. 当前筛选隐藏了任何常用站点：预览与提交都不是完整集合。
 */
export function resolveFavoriteSortState(input: {
  favoriteIds?: readonly number[]
  /** 当前筛选下实际显示的常用站点数量。 */
  displayedCount: number
  /** 排序保存流程未结束（提交至校准完成，或刷新失败等待只读重试）。 */
  saving?: boolean
  /** 有星标切换请求未完成。 */
  toggling?: boolean
}): FavoriteSortState {
  if (input.saving) return { status: 'saving' }
  const { favoriteIds, displayedCount } = input
  if (!favoriteIds) return { status: 'single' }
  if (favoriteIds.length < 2) return { status: 'single' }
  if (input.toggling) {
    return { status: 'hidden', reason: '收藏状态更新中，暂时无法调整顺序。' }
  }
  if (favoriteIds.length > SITE_FAVORITE_ORDER_MAX_ITEMS) {
    return {
      status: 'hidden',
      reason: `常用站点超过 ${SITE_FAVORITE_ORDER_MAX_ITEMS} 个，暂时无法调整顺序。`,
    }
  }
  if (displayedCount < favoriteIds.length) {
    return {
      status: 'hidden',
      reason: '部分常用站点被当前筛选隐藏，暂时无法调整顺序。',
    }
  }
  return { status: 'ready' }
}

/**
 * 两个顺序是否为同一集合（长度一致且互为成员，不考虑先后）。
 * 顺序数组内不应有重复 id，因此长度相等加单向成员判定即互为重排。
 */
export function sameFavoriteMembership(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(b)
  return a.every((id) => set.has(id))
}

/**
 * 保存期间的展示顺序：乐观预览只在成员与最新收藏集合完全一致时生效。集合有增删
 * （并发切换、其他端同步）时旧预览不再适用，退回最新服务端集合与顺序，避免丢新增
 * 项、保留已取消的实心星或诱发误收藏。
 */
export function resolveFavoriteDisplayIds(
  pendingOrder: readonly number[] | null,
  favoriteIds: readonly number[] | undefined,
): readonly number[] | undefined {
  if (pendingOrder === null || !favoriteIds) return undefined
  return sameFavoriteMembership(pendingOrder, favoriteIds) ? pendingOrder : favoriteIds
}

/**
 * 由拖动结束事件换算要提交的新顺序；返回 null 表示不提交（取消、落点无效、顺序
 * 未变或拖动期间集合已变），调用方不发请求。落点为 null 覆盖「明确拖出网格释放」：
 * 碰撞检测在卡片完全离开容器时已不给出落点，这里兜底拒绝。
 */
export function resolveFavoriteReorder(input: {
  /** 拖动开始时记录的完整顺序；null 表示记录丢失，视为不可信。 */
  startIds: readonly number[] | null
  /** 结束时的当前展示顺序。 */
  currentIds: readonly number[]
  activeId: number
  /** 释放落点 id；null 表示没有有效落点。 */
  overId: number | null
}): number[] | null {
  const { startIds, currentIds, activeId, overId } = input
  if (overId === null || activeId === overId) return null
  if (!startIds) return null
  if (
    startIds.length !== currentIds.length ||
    !startIds.every((id, index) => id === currentIds[index])
  ) {
    return null
  }
  const next = moveFavoriteId(currentIds, activeId, overId)
  if (!next || sameFavoriteOrder(next, currentIds)) return null
  return next
}

/**
 * 在现有顺序内把 `fromId` 移动到 `toId` 当前所在的位置；任一 id 不在顺序中
 * 返回 null（调用方视为落点无效，不发起保存）。其余元素保持相对顺序。
 */
export function moveFavoriteId(
  ids: readonly number[],
  fromId: number,
  toId: number,
): number[] | null {
  const from = ids.indexOf(fromId)
  const to = ids.indexOf(toId)
  if (from === -1 || to === -1) return null
  const next = [...ids]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

/** 两个顺序逐位相等（长度不同直接不等）。 */
export const sameFavoriteOrder = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])
