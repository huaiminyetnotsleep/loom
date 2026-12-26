import type { DomainRow } from '@/api'
import type { DomainListState } from './domain-list-query'

/** 与勾选绑定的查询条件：页码与每页条数不在此列，其余条件变化时勾选整体失效。 */
export type SelectionConditions = Omit<DomainListState, 'page' | 'pageSize'>

/** 一条勾选记录：确认框要列出域名，而翻页后当前页已没有其他页的数据。 */
export interface SelectedDomain {
  id: number
  name: string
}

/** 勾选状态 = 已选条目 + 生效时的查询条件；条件对不上时视为没有勾选。 */
export interface DomainSelection {
  conditions: SelectionConditions
  items: SelectedDomain[]
}

/** 表头勾选框的状态：`partial` 渲染为半选。 */
export type PageSelectionState = 'all' | 'partial' | 'none'

/** 新建勾选的闸门：搜索防抖间隙里传 `allowNew: false`，勾选只减不增。 */
export interface ToggleOptions {
  /** false = 间隙里忽略新建勾选，让选择保持为空；缺省 true 维持原有行为。 */
  allowNew?: boolean
}

/** 新建一份勾选状态；带 `items` 时用给定条目替换（用于从既有勾选派生新状态）。 */
export function createSelection(
  conditions: SelectionConditions,
  items: SelectedDomain[] = [],
): DomainSelection {
  return { conditions, items }
}

function sameConditions(a: SelectionConditions, b: SelectionConditions): boolean {
  return (
    a.q === b.q &&
    a.status === b.status &&
    a.tag === b.tag &&
    a.site === b.site &&
    a.sort === b.sort &&
    a.order === b.order
  )
}

/** 条件变化时丢弃旧选择；仅页码变化时保留原状态。 */
export function reconcileSelection(
  selection: DomainSelection,
  conditions: SelectionConditions,
): DomainSelection {
  return sameConditions(selection.conditions, conditions) ? selection : createSelection(conditions)
}

/**
 * 当前条件下有效的勾选；条件（搜索、状态、标签、排序）已变化时返回空数组。
 * 页码与每页条数不在比较范围内，因此翻页和改变每页条数后勾选保留。
 */
export function resolveSelection(
  selection: DomainSelection,
  conditions: SelectionConditions,
): SelectedDomain[] {
  return sameConditions(selection.conditions, conditions) ? selection.items : []
}

/** 勾选或取消一条记录；新勾选的记录排在末尾，确认框按勾选顺序列出。 */
export function toggleDomain(
  selection: DomainSelection,
  domain: DomainRow,
  conditions: SelectionConditions,
  { allowNew = true }: ToggleOptions = {},
): DomainSelection {
  const items = resolveSelection(selection, conditions)
  if (!items.some((item) => item.id === domain.id)) {
    // 防抖间隙里列表还是旧结果：忽略新建勾选，不把它绑到尚未提交的搜索词上。
    if (!allowNew) return selection
    return { conditions, items: [...items, { id: domain.id, name: domain.name }] }
  }
  return { conditions, items: items.filter((item) => item.id !== domain.id) }
}

/** 表头全选：加入当前页全部记录；取消全选：只移除当前页的记录，不影响其他页的勾选。 */
export function togglePage(
  selection: DomainSelection,
  domains: DomainRow[],
  select: boolean,
  conditions: SelectionConditions,
  { allowNew = true }: ToggleOptions = {},
): DomainSelection {
  const items = resolveSelection(selection, conditions)
  if (!select) {
    const pageIds = new Set(domains.map((domain) => domain.id))
    return { conditions, items: items.filter((item) => !pageIds.has(item.id)) }
  }
  // 防抖间隙里列表还是旧结果：忽略全选，不把旧结果的整页绑到尚未提交的搜索词上。
  if (!allowNew) return selection
  const known = new Set(items.map((item) => item.id))
  const additions = domains
    .filter((domain) => !known.has(domain.id))
    .map((domain) => ({ id: domain.id, name: domain.name }))
  return { conditions, items: [...items, ...additions] }
}

/**
 * 编辑成功后同步勾选：更新名称快照（批量删除靠它防误删）。记录已退出当前筛选时
 * 移出勾选——状态筛选按到期日推导的状态精确判断，标签筛选按存储的规范化标签
 * 精确匹配，站点筛选按两组关联的站点编号精确匹配（服务端同为等值比较）；搜索词
 * 同时匹配名称与备注（服务端按 ASCII 小写折叠做字面子串匹配），前端不在此复刻
 * 该口径，因此有搜索词时一律移出，宁可让用户多勾一次，也不把可能已不可见的记录
 * 留在勾选里。排序方向不隐藏行，不在判断之列。
 */
export function updateSelectedAfterEdit(
  selection: DomainSelection,
  domain: DomainRow,
  conditions: SelectionConditions,
): DomainSelection {
  const items = resolveSelection(selection, conditions)
  if (!items.some((item) => item.id === domain.id)) return selection
  const exited =
    (conditions.status !== 'all' && domain.status !== conditions.status) ||
    (conditions.tag !== null && !domain.tags.includes(conditions.tag)) ||
    (conditions.site !== null &&
      domain.registrar_site_id !== conditions.site &&
      domain.dns_site_id !== conditions.site) ||
    conditions.q !== ''
  if (exited) return { conditions, items: items.filter((item) => item.id !== domain.id) }
  return {
    conditions,
    items: items.map((item) => (item.id === domain.id ? { id: item.id, name: domain.name } : item)),
  }
}

/** 单条删除成功后把该记录移出勾选，其余保持不变。 */
export function removeSelected(
  selection: DomainSelection,
  id: number,
  conditions: SelectionConditions,
): DomainSelection {
  const items = resolveSelection(selection, conditions)
  return { conditions, items: items.filter((item) => item.id !== id) }
}

/** 表头勾选框状态：当前页全部已选为 all，部分为 partial，没有勾选或当前页为空为 none。 */
export function pageSelectionState(
  selectedIds: ReadonlySet<number>,
  domains: DomainRow[],
): PageSelectionState {
  if (domains.length === 0) return 'none'
  const selectedCount = domains.filter((domain) => selectedIds.has(domain.id)).length
  if (selectedCount === 0) return 'none'
  return selectedCount === domains.length ? 'all' : 'partial'
}
