import { GripVertical } from 'lucide-react'
import { useMemo, useRef } from 'react'
import type { MouseEvent } from 'react'
import {
  DndContext,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type CollisionDetection,
  type Announcements,
  type DragEndEvent,
  type ClientRect,
} from '@dnd-kit/core'
import {
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { SiteListRow, SiteRow } from '@/api'
import { cn } from '@/lib/utils'
import { useMediaQuery } from '@/lib/use-media-query'
import { HOVER_REVEAL_CLASS, SITE_CARD_GRID_CLASS, SiteCard } from './SiteCard'
import { resolveFavoriteReorder, type FavoriteSortState } from './site-favorite-order'

export interface SiteFavoriteSortableGridProps {
  /** 常用站点，按当前展示顺序（缓存顺序或保存期间的乐观顺序），带账号数量。 */
  sites: SiteListRow[]
  /** 排序资格状态；非 ready 时手柄保留在原位但禁用（aria-disabled + 拦截）。 */
  sortState: FavoriteSortState
  /** 拖动确认后提交的新顺序；`expectedIds` 为提交时的完整展示顺序（并发保护）。 */
  onReorder: (nextIds: number[], expectedIds: number[]) => void
  onToggleFavorite?: (site: SiteRow) => void
  /** 收藏请求进行中的站点 id；透传给星标共享进行中状态。 */
  favoritingIds?: ReadonlySet<number>
  /** 页面级互斥期间（如排序保存）星标整体不可操作；保留焦点，仅拦截点击。 */
  favoriteDisabled?: boolean
  /** 打开某站点的账号清单弹窗；透传给卡片，与普通分组卡片同一入口。 */
  onOpenAccounts?: (event: MouseEvent<HTMLButtonElement>, site: SiteRow) => void
}

/** 两个矩形是否有交集（边界相触不算）。 */
function rectsOverlap(a: ClientRect, b: ClientRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/**
 * 常用站点分组专属的网格：dnd-kit 提供鼠标、触屏与键盘三种拖拽方式，
 * 多列布局用 rectSortingStrategy 保证跨行移动的落点正确。拖动只在左侧手柄
 * 上发起，卡片主体（新标签访问、星标）与页面触屏滚动不受影响；Esc 取消
 * 不产生保存请求，释放或键盘放下才调用 onReorder。
 */
export function SiteFavoriteSortableGrid({
  sites,
  sortState,
  onReorder,
  onToggleFavorite,
  favoritingIds,
  favoriteDisabled,
  onOpenAccounts,
}: SiteFavoriteSortableGridProps) {
  // 鼠标与触屏分开注册，不能用 PointerSensor：它同时响应触摸指针，会抢在
  // TouchSensor 的长按之前激活（移动 5px 即拖拽），触屏长按约束形同虚设。
  // 鼠标移动 5px 才算拖拽（与点击区分）；触屏必须长按 200ms 且位移不超过
  // 容差 5px，快速滑动不会误拖。Esc 在所有传感器下都取消拖拽。
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  // 页面级只注册一次，结果传给每个卡片，避免逐项监听媒体查询。
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

  // 拖出的卡片与网格容器完全没有交集即视为拖出网格：碰撞检测不给出落点，
  // 释放等同取消，closestCenter「总能命中最近项」的问题被挡在外面；容器内的
  // 行间空隙仍由 closestCenter 兜底，键盘移动（卡片始终在容器内）不受影响。
  const gridRef = useRef<HTMLUListElement | null>(null)
  const collisionDetection = useMemo<CollisionDetection>(
    () => (args) => {
      const container = gridRef.current?.getBoundingClientRect()
      if (container && !rectsOverlap(container, args.collisionRect)) return []
      return closestCenter(args)
    },
    [],
  )

  const ids = useMemo(() => sites.map((site) => site.id), [sites])
  const namesById = useMemo(() => new Map(sites.map((site) => [site.id, site.name])), [sites])

  // 拖动各阶段给屏幕阅读器的中文播报；名称在拖动开始时已定，播报按 id 查当前映射。
  const announcements = useMemo<Announcements>(
    () => ({
      onDragStart: ({ active }) =>
        `开始拖动「${namesById.get(Number(active.id)) ?? ''}」。按方向键移动，空格或回车放下，Esc 取消`,
      onDragOver: ({ over }) =>
        over ? `位于「${namesById.get(Number(over.id)) ?? ''}」的位置` : undefined,
      onDragEnd: ({ over }) =>
        over ? `已放在「${namesById.get(Number(over.id)) ?? ''}」的位置` : undefined,
      onDragCancel: () => '已取消拖动，顺序未改变',
    }),
    [namesById],
  )

  // 拖动开始时的完整顺序：结束时集合或顺序已变（筛选/收藏/保存状态变化）则放弃保存。
  const dragStartIdsRef = useRef<number[] | null>(null)
  const handleDragStart = () => {
    dragStartIdsRef.current = [...ids]
  }

  const handleDragEnd = (event: DragEndEvent) => {
    // 先读取再清空：赋值后 TS 会把引用 narrowed 成 null，影响后续判断。
    const startIds = dragStartIdsRef.current
    dragStartIdsRef.current = null
    if (sortState.status !== 'ready') return
    // 提交判定集中在 resolveFavoriteReorder：落点无效（含拖出网格）、顺序没变或
    // 拖动期间集合已变时都不保存，也不发请求。
    const next = resolveFavoriteReorder({
      startIds,
      currentIds: ids,
      activeId: Number(event.active.id),
      overId: event.over === null ? null : Number(event.over.id),
    })
    if (!next) return
    onReorder(next, ids)
  }

  const handleDragCancel = () => {
    dragStartIdsRef.current = null
  }

  const showHandle = sortState.status !== 'single'
  const draggable = sortState.status === 'ready'

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      // 拖动期间实时测量落点，多列网格移动时位置反馈及时。
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      accessibility={{
        screenReaderInstructions: {
          draggable:
            '拖拽排序：按空格或回车拾起卡片，用方向键移动到目标位置，再按空格或回车放下；按 Esc 取消并恢复原顺序。',
        },
        announcements,
      }}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <ul ref={gridRef} className={SITE_CARD_GRID_CLASS}>
          {sites.map((site) => (
            <SortableFavoriteCard
              key={site.id}
              site={site}
              showHandle={showHandle}
              draggable={draggable}
              reducedMotion={reducedMotion}
              favoritePending={favoritingIds?.has(site.id)}
              favoriteDisabled={favoriteDisabled}
              onToggleFavorite={onToggleFavorite}
              onOpenAccounts={onOpenAccounts}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

interface SortableFavoriteCardProps {
  site: SiteListRow
  /** 是否渲染拖拽手柄（单个常用站点时无手柄）。 */
  showHandle: boolean
  /** 手柄是否可发起拖拽；false 时保留聚焦能力但 aria-disabled 且不响应。 */
  draggable: boolean
  /** 尊重减少动态效果：拖动位移不做过渡动画。 */
  reducedMotion: boolean
  favoritePending?: boolean
  favoriteDisabled?: boolean
  onToggleFavorite?: (site: SiteRow) => void
  onOpenAccounts?: (event: MouseEvent<HTMLButtonElement>, site: SiteRow) => void
}

function SortableFavoriteCard({
  site,
  showHandle,
  draggable,
  reducedMotion,
  favoritePending,
  favoriteDisabled,
  onToggleFavorite,
  onOpenAccounts,
}: SortableFavoriteCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: site.id, disabled: !draggable })

  // 手柄是独立的紧凑按钮：可拖拽时 touch-none 让长按拖拽手势不被页面滚动吞掉
  // （浏览器一旦开始滚动就会以 pointercancel 打断未激活的触屏手势），代价是
  // 未长按的快速滑动在手柄上不滚动页面——28px 的小按钮之外页面滚动不受影响。
  // 禁用时保留在原位（aria-disabled）、不带 touch-none，滑动照常滚动页面。
  const handle = showHandle ? (
    <button
      type="button"
      ref={setActivatorNodeRef}
      aria-label={`拖动调整「${site.name}」的顺序`}
      {...attributes}
      {...listeners}
      aria-roledescription="可排序卡片"
      className={cn(
        'ml-1.5 mr-0.5 flex size-7 shrink-0 items-center justify-center self-center rounded-md text-muted-foreground outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring',
        draggable
          ? cn('cursor-grab touch-none active:cursor-grabbing', HOVER_REVEAL_CLASS)
          : 'cursor-default text-muted-foreground/60',
      )}
    >
      <GripVertical className="size-4" aria-hidden="true" />
    </button>
  ) : null

  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition: reducedMotion ? undefined : transition,
      }}
      className={cn(
        'min-w-0',
        isDragging &&
          'relative z-50 [&>[data-site-card]]:shadow-md [&>[data-site-card]]:ring-foreground/25',
      )}
    >
      <SiteCard
        site={site}
        favoriteOnly
        favorite
        favoritePending={favoritePending}
        favoriteDisabled={favoriteDisabled}
        onToggleFavorite={onToggleFavorite}
        onOpenAccounts={onOpenAccounts}
        leadingSlot={handle}
      />
    </li>
  )
}
