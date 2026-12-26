import type { SiteRow } from '@/api'
import type { SiteActiveFilter } from './site-list-query'

/**
 * 与勾选绑定的查询条件：页码与每页条数不在此列，其余条件变化时勾选整体失效。
 * `q` 取输入框中的搜索词（去首尾空格）而非已防抖提交的值——用户刚开始输入新
 * 搜索、列表还是旧结果的防抖间隙里，旧勾选就已失效，不会对着即将变化的
 * 结果发起批量删除。
 */
export interface SiteSelectionConditions {
  q: string
  category: string | null
  active: SiteActiveFilter
}

/** 一条勾选记录：确认框要列出名称与网址快照，翻页后当前页已没有其他页的数据。 */
export interface SelectedSite {
  id: number
  name: string
  url: string
}

/** 勾选状态 = 已选条目 + 生效时的查询条件；条件对不上时视为没有勾选。 */
export interface SiteSelection {
  conditions: SiteSelectionConditions
  items: SelectedSite[]
}

/** 表头勾选框的状态：`partial` 渲染为半选。 */
export type PageSelectionState = 'all' | 'partial' | 'none'

/** 新建勾选的闸门：搜索防抖间隙里传 `allowNew: false`，勾选只减不增。 */
export interface ToggleOptions {
  /** false = 间隙里忽略新建勾选，让选择保持为空；缺省 true 维持原有行为。 */
  allowNew?: boolean
}

/** 新建一份勾选状态。 */
export function createSelection(
  conditions: SiteSelectionConditions,
  items: SelectedSite[] = [],
): SiteSelection {
  return { conditions, items }
}

function sameConditions(a: SiteSelectionConditions, b: SiteSelectionConditions): boolean {
  return a.q === b.q && a.category === b.category && a.active === b.active
}

/** 条件变化时丢弃旧选择；仅页码与每页条数变化时保留原状态。 */
export function reconcileSelection(
  selection: SiteSelection,
  conditions: SiteSelectionConditions,
): SiteSelection {
  return sameConditions(selection.conditions, conditions) ? selection : createSelection(conditions)
}

/**
 * 当前条件下有效的勾选；条件（搜索输入、分类、启用）已变化时返回空数组。
 * 页码与每页条数不在比较范围内，因此翻页和改变每页条数后勾选保留。
 */
export function resolveSelection(
  selection: SiteSelection,
  conditions: SiteSelectionConditions,
): SelectedSite[] {
  return sameConditions(selection.conditions, conditions) ? selection.items : []
}

/** 勾选或取消一条记录；新勾选的记录排在末尾，确认框按勾选顺序列出。 */
export function toggleSite(
  selection: SiteSelection,
  site: SiteRow,
  conditions: SiteSelectionConditions,
  { allowNew = true }: ToggleOptions = {},
): SiteSelection {
  const items = resolveSelection(selection, conditions)
  if (!items.some((item) => item.id === site.id)) {
    // 防抖间隙里列表还是旧结果：忽略新建勾选，不把它绑到尚未提交的搜索词上。
    if (!allowNew) return selection
    return { conditions, items: [...items, { id: site.id, name: site.name, url: site.url }] }
  }
  return { conditions, items: items.filter((item) => item.id !== site.id) }
}

/** 表头全选：加入当前页全部记录；取消全选：只移除当前页的记录，不影响其他页的勾选。 */
export function togglePage(
  selection: SiteSelection,
  sites: SiteRow[],
  select: boolean,
  conditions: SiteSelectionConditions,
  { allowNew = true }: ToggleOptions = {},
): SiteSelection {
  const items = resolveSelection(selection, conditions)
  if (!select) {
    const pageIds = new Set(sites.map((site) => site.id))
    return { conditions, items: items.filter((item) => !pageIds.has(item.id)) }
  }
  // 防抖间隙里列表还是旧结果：忽略全选，不把旧结果的整页绑到尚未提交的搜索词上。
  if (!allowNew) return selection
  const known = new Set(items.map((item) => item.id))
  const additions = sites
    .filter((site) => !known.has(site.id))
    .map((site) => ({ id: site.id, name: site.name, url: site.url }))
  return { conditions, items: [...items, ...additions] }
}

/** 表头勾选框状态：当前页全部已选为 all，部分为 partial，没有勾选或当前页为空为 none。 */
export function pageSelectionState(
  selectedIds: ReadonlySet<number>,
  sites: SiteRow[],
): PageSelectionState {
  if (sites.length === 0) return 'none'
  const selectedCount = sites.filter((site) => selectedIds.has(site.id)).length
  if (selectedCount === 0) return 'none'
  return selectedCount === sites.length ? 'all' : 'partial'
}

/** 单条删除成功后把该记录移出勾选，其余保持不变。 */
export function removeSelected(
  selection: SiteSelection,
  id: number,
  conditions: SiteSelectionConditions,
): SiteSelection {
  const items = resolveSelection(selection, conditions)
  return { conditions, items: items.filter((item) => item.id !== id) }
}

/** 启用状态筛选下，该启用状态会让记录从列表里消失。 */
export function exitsActiveFilter(active: SiteActiveFilter, isActive: boolean): boolean {
  return (active === 'active' && !isActive) || (active === 'inactive' && isActive)
}

/**
 * 启用开关成功后同步勾选：当前按启用状态筛选且切换后的状态让该行消失时移出勾选，
 * 避免已不可见的记录仍被批量删除；无此类筛选时勾选保持不变。
 */
export function removeSelectedAfterToggle(
  selection: SiteSelection,
  id: number,
  isActive: boolean,
  conditions: SiteSelectionConditions,
): SiteSelection {
  if (!exitsActiveFilter(conditions.active, isActive)) return selection
  return removeSelected(selection, id, conditions)
}

/**
 * 编辑成功后同步勾选：更新名称与网址快照（批量删除靠它们防误删）。记录已退出
 * 当前筛选时移出勾选——分类与启用状态可精确判断；搜索词同时匹配备注（服务端
 * 按 ASCII 小写折叠做字面子串匹配），前端不在此复刻该口径，因此有搜索词时一律
 * 移出，宁可让用户多勾一次，也不把可能已不可见的记录留在勾选里。
 */
export function updateSelectedAfterEdit(
  selection: SiteSelection,
  site: SiteRow,
  conditions: SiteSelectionConditions,
): SiteSelection {
  const items = resolveSelection(selection, conditions)
  if (!items.some((item) => item.id === site.id)) return selection
  const exited =
    exitsActiveFilter(conditions.active, site.is_active) ||
    (conditions.category !== null && site.category !== conditions.category) ||
    conditions.q !== ''
  if (exited) return { conditions, items: items.filter((item) => item.id !== site.id) }
  return {
    conditions,
    items: items.map((item) =>
      item.id === site.id ? { id: site.id, name: site.name, url: site.url } : item,
    ),
  }
}
