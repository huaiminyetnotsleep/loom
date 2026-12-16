import type { SiteListRow } from '@/api'

/** 卡片视图分组的展示名；分类为空的站点在无同名真实分类时统一归入该组并按名称参与排序。 */
export const UNCATEGORIZED_GROUP_LABEL = '未分类'

/** 与真实分类「未分类」并存时空分类组的区分名；再被占用则追加序号（如「未分类（未设置 2）」）。 */
export const UNSET_GROUP_FALLBACK_LABEL = `${UNCATEGORIZED_GROUP_LABEL}（未设置）`

/** 常用分组的展示名；真实分类同名时让出原名，改用区分名。 */
export const FAVORITES_GROUP_LABEL = '常用站点'

/** 与真实分类「常用站点」并存时常用分组的区分名；再被占用则追加序号（如「常用站点（收藏 2）」）。 */
export const FAVORITES_GROUP_FALLBACK_LABEL = `${FAVORITES_GROUP_LABEL}（收藏）`

/** 常用分组的固定 DOM id：不带分类名前缀，与任何 `site-category-*` 的 slug 都不可能冲突。 */
export const FAVORITES_GROUP_ID = 'site-favorites'

export interface SiteCategoryGroup {
  /** 导航定位用的唯一 DOM id；由分类名生成并消解重名。 */
  id: string
  /** 分组展示名；未设置分类的站点为「未分类」，与真实分类同名时改为区分文案。 */
  name: string
  /** 组内站点，保持服务端返回的稳定顺序。 */
  sites: SiteListRow[]
  /** 常用分组为 true：卡片只保留主体与取消常用星标，不再提供编辑/删除入口。 */
  favorite?: boolean
}

/** 分组名排序器：中文按拼音自然顺序、数字按数值大小比较。 */
const categoryNameCollator = new Intl.Collator('zh', { numeric: true })

/** 以拉丁字母或数字开头的名字排在一组，其余（汉字、符号等）排在另一组。 */
function scriptRank(name: string): 0 | 1 {
  return /^[a-z0-9]/i.test(name) ? 0 : 1
}

/**
 * 分组名比较：拉丁字母/数字开头的组名排在汉字等之前（与文件管理器的中文排序习惯一致），
 * 同组内按中文自然顺序比较；不同写法但比较结果相同的名字（如大小写差异）
 * 回退逐码元比较，保证排序在任何环境下都确定。
 */
function compareCategoryNames(a: string, b: string): number {
  const rankOrder = scriptRank(a) - scriptRank(b)
  if (rankOrder !== 0) return rankOrder
  const order = categoryNameCollator.compare(a, b)
  if (order !== 0) return order
  return a < b ? -1 : a > b ? 1 : 0
}

/** 分类名 → DOM 安全短 id：保留字母与数字，其余折叠为连字符；全被折叠时用 group 兜底。 */
function categorySlug(category: string): string {
  const slug = category
    .trim()
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'group'
}

const GROUP_ID_PREFIX = 'site-category-'

/**
 * 解出未被真实分类占用的分组展示名：候选依次为 `label`、`${label}（${distinguisher}）`、
 * `${label}（${distinguisher} 2）`…，取第一个未占用的名字（真实分类永远保留原名）。
 * 用户真实填写的分类名（含恰好与分组展示名同名的）不与程序生成的分组合并；
 * 工具栏按「未分类」筛选时也只命中真实分类，与此同一约定。
 */
function resolveGroupName(
  label: string,
  distinguisher: string,
  occupied: ReadonlySet<string>,
): string {
  let candidate = label
  let suffix = 2
  while (occupied.has(candidate)) {
    candidate =
      suffix === 2 ? `${label}（${distinguisher}）` : `${label}（${distinguisher} ${suffix - 1}）`
    suffix += 1
  }
  return candidate
}

/**
 * 把站点按分类分组：真实分类（含恰好叫「未分类」的）按原名入桶，
 * 未设置分类（null 或空白）单独成组，展示名经 resolveGroupName 区分重名。
 * 组名按上述顺序排列，组内保持传入顺序；同形 id（如「a b」与「a-b」）
 * 给后续分组追加序号，保证导航项与分组一一对应。
 */
export function buildCategoryGroups(sites: readonly SiteListRow[]): SiteCategoryGroup[] {
  // 桶键为 trim 后的分类名，空串专指未设置分类，与任何真实分类名（含「未分类」）分开入桶。
  const buckets = new Map<string, SiteListRow[]>()
  for (const site of sites) {
    const key = site.category?.trim() ?? ''
    const bucket = buckets.get(key)
    if (bucket) bucket.push(site)
    else buckets.set(key, [site])
  }

  const unsetName = resolveGroupName(UNCATEGORIZED_GROUP_LABEL, '未设置', new Set(buckets.keys()))
  const named = [...buckets.entries()].map(([key, groupSites]) => ({
    name: key === '' ? unsetName : key,
    groupSites,
  }))
  named.sort((a, b) => compareCategoryNames(a.name, b.name))

  const usedIds = new Set<string>()
  return named.map(({ name, groupSites }) => {
    const base = GROUP_ID_PREFIX + categorySlug(name)
    let id = base
    let suffix = 2
    while (usedIds.has(id)) {
      id = `${base}-${suffix}`
      suffix += 1
    }
    usedIds.add(id)
    return { id, name, sites: groupSites }
  })
}

/** 常用分组命中的站点：按收藏顺序取与当前筛选命中结果的交集，已删站点自然滤除。 */
export function pickFavoriteSites(
  sites: readonly SiteListRow[],
  favoriteIds: readonly number[],
): SiteListRow[] {
  const byId = new Map(sites.map((site) => [site.id, site]))
  const picked: SiteListRow[] = []
  for (const id of favoriteIds) {
    const site = byId.get(id)
    if (site) picked.push(site)
  }
  return picked
}

/**
 * 组装卡片视图分组：命中收藏非空时把「常用站点」分组插到最前，展示名经
 * resolveGroupName 区分与真实分类的同名冲突；分组 id 用固定值，
 * 与分类 slug 命名空间隔离。普通分组保持 buildCategoryGroups 的顺序与 id 不变。
 */
export function buildSiteGroups(
  sites: readonly SiteListRow[],
  favoriteIds: readonly number[],
): SiteCategoryGroup[] {
  const groups = buildCategoryGroups(sites)
  if (favoriteIds.length === 0) return groups
  const favoriteSites = pickFavoriteSites(sites, favoriteIds)
  if (favoriteSites.length === 0) return groups
  const name = resolveGroupName(
    FAVORITES_GROUP_LABEL,
    '收藏',
    new Set(groups.map((group) => group.name)),
  )
  return [{ id: FAVORITES_GROUP_ID, name, sites: favoriteSites, favorite: true }, ...groups]
}
