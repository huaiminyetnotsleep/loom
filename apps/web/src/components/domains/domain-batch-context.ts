import {
  hasDateDependentFilter,
  type SelectedDomain,
  type SelectionConditions,
  type SelectionDateBasis,
} from './domain-selection'

/**
 * 批量删除确认框的有效性上下文：确认框打开时记下 key，提交与渲染时重新计算比对。
 * - 系统时区阻断、列表失败或选中为空时不可批量删除（key 为 null）；
 * - 依赖日期的状态筛选还把客户端查询日期与服务器快照日期纳入 key，任一变化即失效；
 *   同条件翻页/改每页条数导致新键短暂无数据时，确认基准虽保留，入口先不可用；
 * - 无日期筛选时不因日期变化失效，但时区阻断仍会让 key 变成 null；
 * - 选中目标的 id 与名称快照纳入 key，编辑改名、单删或清空后旧确认不会删到旧目标。
 */
export function createDomainBatchDeleteContextKey(input: {
  conditions: SelectionConditions
  dateBasis: SelectionDateBasis
  items: readonly SelectedDomain[]
  systemBlocked: boolean
  listFailed: boolean
  /** 当前查询键仍在等待首次响应、尚无本轮可确认的列表快照。 */
  listUnconfirmed?: boolean
}): string | null {
  if (input.systemBlocked || input.listFailed || input.items.length === 0) return null
  const datedFilter = hasDateDependentFilter(input.conditions)
  let scope = 'all'
  if (datedFilter) {
    if (input.listUnconfirmed) return null
    const { clientDate, listDate } = input.dateBasis
    if (clientDate === null || listDate === null) return null
    scope = `dated:${clientDate}|${listDate}`
  }
  const targets = input.items.map((item) => [item.id, item.name])
  return JSON.stringify([scope, targets])
}
