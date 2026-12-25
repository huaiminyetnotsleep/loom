import { useMemo, useRef } from 'react'
import type { MouseEvent } from 'react'
import type { SiteListRow, SiteRow } from '@/api'
import { cn } from '@/lib/utils'
import { buildSiteGroups } from './site-groups'
import { SECTION_SCROLL_MARGIN_CLASS } from './category-scroll'
import { SITE_CARD_GRID_CLASS } from './SiteCard'
import { SiteCard } from './SiteCard'
import { SiteEmptyState } from './SiteEmptyState'
import { SiteFavoriteSortableGrid } from './SiteFavoritesSortable'
import type { FavoriteSortState } from './site-favorite-order'
import {
  scrollSectionIntoView,
  useCategoryNavAutoScroll,
  useCategoryNavKeepVisible,
  useCategoryScrollSpy,
} from './use-category-scroll'

export interface SiteCategoryGroupsProps {
  /** 当前筛选命中的全部站点（卡片视图整表加载的结果，带账号数量）。 */
  sites: SiteListRow[]
  /** 常用站点 id（按服务端顺序）；undefined 表示收藏数据未就绪，星标不可操作。 */
  favoriteIds?: readonly number[]
  /** 常用分组展示顺序（保存期间的乐观顺序）；缺省用 favoriteIds 本身。 */
  favoriteDisplayIds?: readonly number[]
  /** 常用分组排序资格；提供后常用分组改用可排序网格渲染。 */
  favoriteSort?: FavoriteSortState
  /** 拖动确认后提交新顺序；`expectedIds` 为提交时的完整展示顺序。 */
  onReorderFavorites?: (nextIds: number[], expectedIds: number[]) => void
  /** 收藏请求进行中的站点 id；同站点两处星标共享进行中状态。 */
  favoritingIds?: ReadonlySet<number>
  /** 页面级互斥期间（如排序保存）星标整体不可操作；保留焦点，仅拦截点击。 */
  favoriteDisabled?: boolean
  onToggleFavorite?: (site: SiteRow) => void
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  onCreate?: () => void
  onEdit: (site: SiteRow) => void
  onDelete: (site: SiteRow) => void
  /** 打开某站点的账号清单弹窗；弹窗由页面统一持有并记录触发按钮。 */
  onOpenAccounts?: (event: MouseEvent<HTMLButtonElement>, site: SiteRow) => void
}

/** 导航按钮展示的分组条目：id 用于定位，count 来自当前筛选的命中数。 */
interface CategoryNavItem {
  id: string
  name: string
  count: number
}

const NAV_COUNT_CLASS = 'shrink-0 text-xs tabular-nums text-muted-foreground'

interface NavButtonProps {
  item: CategoryNavItem
  active: boolean
  /** 窄屏（横向滚动）导航按钮需要占位收缩；桌面导航按钮占满整列。 */
  variant: 'mobile' | 'desktop'
  onSelect: (id: string) => void
}

function CategoryNavButton({ item, active, variant, onSelect }: NavButtonProps) {
  return (
    <button
      type="button"
      data-category-id={item.id}
      aria-current={active ? 'true' : undefined}
      onClick={() => onSelect(item.id)}
      className={cn(
        'flex items-center gap-2 text-sm font-normal outline-none transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring',
        // 桌面按钮同样是纵向 flex 滚动容器的子项，禁止收缩才能在分类超多时
        // 保持 32px 高度、由容器 overflow-y-auto 真正滚动。
        variant === 'mobile'
          ? 'h-8 shrink-0 rounded-full px-3 text-xs'
          : 'h-8 w-full shrink-0 rounded-lg px-3',
        active
          ? 'bg-accent font-medium text-foreground'
          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
      )}
    >
      <span className="min-w-0 truncate">{item.name}</span>
      <span className={cn('ml-auto', NAV_COUNT_CLASS)}>{item.count}</span>
    </button>
  )
}

/**
 * 站点卡片视图的分组展示：全部命中站点按分类分组，「未分类」兜底空分类；
 * 命中收藏非空时最前方插入「常用站点」分组（按收藏顺序展示，可拖拽排序时
 * 用可排序网格渲染）。有多个分组时提供分类导航——桌面在左侧纵向吸附，
 * 窄屏在顶部横向滚动；点击导航只在页面内定位分组，高亮随实际滚动位置同步。
 */
export function SiteCategoryGroups({
  sites,
  favoriteIds,
  favoriteDisplayIds,
  favoriteSort,
  onReorderFavorites,
  favoritingIds,
  favoriteDisabled,
  onToggleFavorite,
  filtered = false,
  onClearFilters,
  onCreate,
  onEdit,
  onDelete,
  onOpenAccounts,
}: SiteCategoryGroupsProps) {
  const groups = useMemo(
    () => buildSiteGroups(sites, favoriteDisplayIds ?? favoriteIds ?? []),
    [sites, favoriteDisplayIds, favoriteIds],
  )
  const favoriteSet = useMemo(() => new Set(favoriteIds ?? []), [favoriteIds])
  const groupIds = useMemo(() => groups.map((group) => group.id), [groups])
  const activeId = useCategoryScrollSpy(groupIds)
  const showNav = groups.length > 1

  // 窄屏横向导航：当前项变化时在容器内滚动到可视范围，不牵动页面。
  const mobileNavRef = useRef<HTMLElement | null>(null)
  useCategoryNavAutoScroll(activeId, mobileNavRef)
  // 桌面纵向导航：分类多到自身可滚动时，当前项超出容器边缘才最小移动，不干扰手动查找。
  const desktopNavRef = useRef<HTMLDivElement | null>(null)
  useCategoryNavKeepVisible(activeId, desktopNavRef)

  if (groups.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/20">
        <SiteEmptyState filtered={filtered} onClearFilters={onClearFilters} onCreate={onCreate} />
      </div>
    )
  }

  const navItems: CategoryNavItem[] = groups.map((group) => ({
    id: group.id,
    name: group.name,
    count: group.sites.length,
  }))

  return (
    <div className={cn('min-w-0', showNav && 'flex flex-col gap-3 lg:flex-row lg:gap-6')}>
      {showNav && (
        <>
          {/* 窄屏：顶部横向滚动条，不撑宽页面；display:none 的副本不进入可访问树。 */}
          <nav
            aria-label="分类导航"
            ref={mobileNavRef}
            className="flex gap-1.5 overflow-x-auto pb-1 lg:hidden"
          >
            {navItems.map((item) => (
              <CategoryNavButton
                key={item.id}
                item={item}
                active={item.id === activeId}
                variant="mobile"
                onSelect={scrollSectionIntoView}
              />
            ))}
          </nav>
          {/* 桌面：左侧纵向导航，随页面滚动吸附在顶栏下方；分类多时自身可滚动，
              当前高亮项由 useCategoryNavKeepVisible 保持在容器可视范围内。 */}
          <nav aria-label="分类导航" className="hidden w-44 shrink-0 lg:block">
            <div
              ref={desktopNavRef}
              className="sticky top-16 flex max-h-[calc(100dvh-4rem)] flex-col gap-0.5 overflow-y-auto pb-1"
            >
              {navItems.map((item) => (
                <CategoryNavButton
                  key={item.id}
                  item={item}
                  active={item.id === activeId}
                  variant="desktop"
                  onSelect={scrollSectionIntoView}
                />
              ))}
            </div>
          </nav>
        </>
      )}
      {/* 分组区块间 32px 留白；section 自身无 margin，不会与 gap 双重叠加。 */}
      <div className="min-w-0 flex-1 space-y-8">
        {groups.map((group) => (
          <section
            key={group.id}
            id={group.id}
            aria-labelledby={`${group.id}-heading`}
            className={SECTION_SCROLL_MARGIN_CLASS}
          >
            {/* 分隔线紧贴标题（6px），与首行卡片之间留 16px。 */}
            <div className="mb-4 flex items-baseline gap-2 border-b border-border/60 pb-1.5">
              <h2
                id={`${group.id}-heading`}
                className="min-w-0 truncate text-sm font-medium tracking-tight"
              >
                {group.name}
              </h2>
              <span className={cn('ml-auto', NAV_COUNT_CLASS)} aria-hidden="true">
                {group.sites.length}
              </span>
            </div>
            {/* 常用分组的排序提示：可排序时给一句操作指引，被筛选隐藏时给禁用原因；
                保存中的提示交给 toast 与禁用的手柄，不在此闪烁文字。 */}
            {group.favorite &&
              favoriteSort &&
              (favoriteSort.status === 'ready' || favoriteSort.status === 'hidden') && (
                <p className="-mt-2.5 mb-3 text-xs text-muted-foreground">
                  {favoriteSort.status === 'ready'
                    ? '拖动左侧手柄，或用键盘调整常用站点顺序。'
                    : favoriteSort.reason}
                </p>
              )}
            {group.favorite && favoriteSort && onReorderFavorites ? (
              <SiteFavoriteSortableGrid
                sites={group.sites}
                sortState={favoriteSort}
                onReorder={onReorderFavorites}
                onToggleFavorite={onToggleFavorite}
                favoritingIds={favoritingIds}
                favoriteDisabled={favoriteDisabled}
                onOpenAccounts={onOpenAccounts}
              />
            ) : (
              <ul className={SITE_CARD_GRID_CLASS}>
                {group.sites.map((site) => (
                  <li key={site.id} className="min-w-0">
                    <SiteCard
                      site={site}
                      onEdit={onEdit}
                      onDelete={onDelete}
                      onOpenAccounts={onOpenAccounts}
                      // 常用分组卡片只保留主体与取消常用星标；普通分类组保留该站点及全部操作。
                      favoriteOnly={group.favorite}
                      // 收藏数据未就绪（favoriteIds 为 undefined）时传 undefined：星标进入
                      // 不可操作的未知态，不把未知当作全未收藏；常用分组成员必然命中，恒为 true。
                      favorite={favoriteIds === undefined ? undefined : favoriteSet.has(site.id)}
                      favoritePending={favoritingIds?.has(site.id)}
                      favoriteDisabled={favoriteDisabled}
                      onToggleFavorite={onToggleFavorite}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
