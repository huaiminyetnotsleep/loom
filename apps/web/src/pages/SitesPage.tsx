import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SiteRow } from '@/api'
import { sitesQueryKey, updateSite } from '@/api'
import { SiteCategoryGroups } from '@/components/sites/SiteCategoryGroups'
import { SiteDeleteDialog } from '@/components/sites/SiteDeleteDialog'
import { SiteFormDialog } from '@/components/sites/SiteFormDialog'
import { SiteTable } from '@/components/sites/SiteTable'
import { SiteToolbar } from '@/components/sites/SiteToolbar'
import { describeSiteError } from '@/components/sites/site-errors'
import { notifySiteToggled, notifySiteToggleFailed } from '@/components/sites/site-toast'
import {
  SITES_DEFAULT_PAGE_SIZE,
  SITES_PAGE_SIZE_OPTIONS,
  hasActiveFilters,
  toSiteListFilters,
} from '@/components/sites/site-list-query'
import { useSiteAllSites } from '@/components/sites/use-site-all'
import { useSiteList } from '@/components/sites/use-site-list'
import { useSiteView } from '@/components/sites/use-site-view'
import { isUsableDialogOpener, shouldRestoreLayoutFocus } from '@/components/sites/site-focus'
import { NotesDialog } from '@/components/shared/NotesDialog'
import { Pagination } from '@/components/shared/Pagination'
import { useNotesDialog } from '@/components/shared/use-notes-dialog'
import { listPageLoading } from '@/components/shared/use-list-query'
import { focusFirstVisible } from '@/lib/focus'
import { useMediaQuery } from '@/lib/use-media-query'
import { useGlobalLoading } from '@/stores/loading'
import { Button } from '@/components/ui/button'

/** 与 Tailwind 的 lg 断点一致（64rem = 1024px）：以下只显示卡片，及以上显示所选视图。 */
const DESKTOP_LAYOUT_QUERY = '(min-width: 64rem)'

/** 启用开关一次切换的载荷。 */
interface ToggleActiveVariables {
  site: SiteRow
  /** 切换后的启用状态。 */
  active: boolean
}

/** 列表加载失败的错误行：卡片与表格视图共用文案，仅重试的查询不同。 */
function listErrorRow(onRetry: () => void) {
  return (
    <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
      <span>站点列表加载失败。</span>
      <Button type="button" variant="link" onClick={onRetry}>
        重试
      </Button>
    </div>
  )
}

/** 两个视图共用的加载占位。 */
const listLoadingBlock = <div className="min-h-64" aria-busy="true" />

export default function SitesPage() {
  const queryClient = useQueryClient()

  // 断点监听只注册一次；窄屏固定卡片，桌面端使用可记忆的视图偏好。
  const desktopLayout = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const { view, selectView } = useSiteView(desktopLayout)

  // 表格视图使用服务端分页；卡片视图改走整表加载，两个查询互不预取。
  const {
    state,
    searchInput,
    setSearchInput,
    setCategory,
    setActive,
    setPage,
    setPageSize,
    clearFilters,
    query,
  } = useSiteList({ enabled: view === 'table' })
  // 卡片筛选不含分页；React Query 按内容序列化缓存键，翻页/改每页条数不会触发整表重取。
  const cardFilters = toSiteListFilters(state)
  const cardQuery = useSiteAllSites({ filters: cardFilters, enabled: view === 'card' })
  const cardSites = cardQuery.data?.sites ?? []
  const cardTotal = cardQuery.data?.total ?? 0

  const sites = query.data?.sites ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? SITES_DEFAULT_PAGE_SIZE
  const filtered = hasActiveFilters(state)
  // 卡片视图只在首次整表加载期间显示加载态；表格沿用页码回落前的加载判定。
  const loading = view === 'card' ? cardQuery.isPending : listPageLoading(query, sites, total)
  useGlobalLoading(loading)

  // 只播报当前视图已取到数据的总数，尚未取到时保持为空，避免读出另一视图的旧值。
  const totalAnnouncement =
    view === 'card'
      ? cardQuery.data
        ? `共 ${cardTotal} 个站点`
        : ''
      : query.data
        ? `共 ${total} 个站点`
        : ''

  // 表单为谁打开：null + 关闭 = 没打开；null + 打开 = 新建；某个站点 = 编辑。
  const [formSite, setFormSite] = useState<SiteRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  // 删除确认为哪个站点打开；null 表示关闭。
  const [deleteSite, setDeleteSite] = useState<SiteRow | null>(null)
  // 打开对话框时拥有焦点的元素，关闭后把焦点还给它；原元素随行删除/列表刷新消失时退回新建按钮。
  const openerRef = useRef<HTMLElement | null>(null)
  const createButtonRef = useRef<HTMLButtonElement | null>(null)

  // 记录页面内最后获得焦点的元素：断点切换卸载列表或视图切换组时浏览器会把焦点掉回 body，
  // 用它区分「原控件真的随视图消失」与「本来就没有焦点或故意失焦」。
  const lastFocusedRef = useRef<Element | null>(null)

  // 备注弹窗由页面统一持有，切换视图或断点时不会被卸载；原触发按钮消失时焦点退回新建按钮。
  const {
    target: notesSite,
    openNotes,
    closeNotes,
    restoreNotesFocus,
  } = useNotesDialog<SiteRow>(createButtonRef)

  const dialogOpen = formOpen || deleteSite !== null || notesSite !== null

  // 断点变化可能卸载当前列表视图或视图切换组；只有原聚焦控件确实消失且焦点已掉回 body 时才兜底，
  // 初始加载、本来就在 body、焦点仍在其它控件或弹窗内时都不抢焦点。
  const previousDesktopLayoutRef = useRef(desktopLayout)
  useEffect(() => {
    if (previousDesktopLayoutRef.current === desktopLayout) return
    previousDesktopLayoutRef.current = desktopLayout
    const activeElement = document.activeElement
    const focusLost = activeElement === null || activeElement === document.body
    if (
      !shouldRestoreLayoutFocus({
        focusLost,
        dialogOpen,
        lastFocused: lastFocusedRef.current,
      })
    ) {
      return
    }
    focusFirstVisible(createButtonRef.current)
  }, [desktopLayout, dialogOpen])

  // 非断点导致的卸载（如加载态、错误态）也可能让已记录的焦点节点断开；
  // 放在断点兜底之后清掉陈旧引用，避免之后的断点变化误判为原控件随断点消失。
  useEffect(() => {
    if (lastFocusedRef.current && !lastFocusedRef.current.isConnected) {
      lastFocusedRef.current = null
    }
  })

  const captureOpener = () => {
    const activeElement = document.activeElement
    openerRef.current = isUsableDialogOpener(activeElement) ? activeElement : null
  }

  const openCreate = () => {
    captureOpener()
    setFormSite(null)
    setFormOpen(true)
  }

  const openEdit = (site: SiteRow) => {
    captureOpener()
    setFormSite(site)
    setFormOpen(true)
  }

  const openDelete = (site: SiteRow) => {
    captureOpener()
    setDeleteSite(site)
  }

  // 状态驱动的对话框没有触发器，Radix 关闭后不会自动恢复焦点，这里手动恢复。
  const restoreFocus = (event: Event) => {
    event.preventDefault()
    // 跨断点后原操作按钮可能隐藏，退回新建按钮。
    focusFirstVisible(openerRef.current, createButtonRef.current)
  }

  // 启用开关：请求由页面统一发出；进行中忽略重复切换，结果统一用右下角 toast 提示。
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<number>>(() => new Set())

  // 进行中的拦截用 ref 同步判断：同一时刻的两次触发都发生在重新渲染之前，
  // 只看 togglingIds 这个 state 拦不住，ref 的 Set 原地增删则即时生效。
  const togglingIdsRef = useRef<Set<number>>(new Set())

  const toggleMutation = useMutation({
    mutationFn: async ({ site, active }: ToggleActiveVariables) => {
      await updateSite(site.id, { is_active: active })
      // 当前状态筛选会让这一行在刷新后消失时，先移焦点到新建按钮，避免焦点落空。
      if ((state.active === 'active' && !active) || (state.active === 'inactive' && active)) {
        focusFirstVisible(createButtonRef.current)
      }
      await queryClient.invalidateQueries({ queryKey: sitesQueryKey })
    },
    onSuccess: (_data, variables) => {
      notifySiteToggled(variables.site.name, variables.active)
    },
    onError: (error: unknown, variables) => {
      notifySiteToggleFailed(
        variables.site.name,
        variables.active,
        describeSiteError(error, '操作失败'),
      )
    },
    onSettled: (_data, _error, variables) => {
      togglingIdsRef.current.delete(variables.site.id)
      setTogglingIds((prev) => {
        const next = new Set(prev)
        next.delete(variables.site.id)
        return next
      })
    },
  })

  const handleToggleActive = (site: SiteRow) => {
    if (togglingIdsRef.current.has(site.id)) return
    togglingIdsRef.current.add(site.id)
    setTogglingIds((prev) => new Set(prev).add(site.id))
    toggleMutation.mutate({ site, active: !site.is_active })
  }

  return (
    <div
      className="w-full"
      onFocusCapture={(event) => {
        if (event.target instanceof Element) {
          lastFocusedRef.current = event.target
        }
      }}
      onBlurCapture={(event) => {
        // 用户主动失焦（点到空白、焦点移出页面）时清掉记录；节点随视图卸载时
        // 浏览器可能不发 blur，即使发了节点也已断开，保留引用给断点兜底判断。
        if (event.target instanceof Element && event.target.isConnected) {
          lastFocusedRef.current = null
        }
      }}
    >
      <SiteToolbar
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        category={state.category}
        onCategoryChange={setCategory}
        active={state.active}
        onActiveChange={setActive}
        onCreate={openCreate}
        createButtonRef={createButtonRef}
        view={view}
        onViewChange={selectView}
        desktopLayout={desktopLayout}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {totalAnnouncement}
      </p>
      {view === 'card' ? (
        cardQuery.isError ? (
          listErrorRow(() => void cardQuery.refetch())
        ) : loading ? (
          listLoadingBlock
        ) : (
          <div className="animate-in fade-in-0 duration-200">
            <SiteCategoryGroups
              sites={cardSites}
              filtered={filtered}
              onClearFilters={clearFilters}
              onEdit={openEdit}
              onDelete={openDelete}
            />
          </div>
        )
      ) : query.isError ? (
        listErrorRow(() => void query.refetch())
      ) : loading ? (
        listLoadingBlock
      ) : (
        <div className="animate-in fade-in-0 duration-200">
          <SiteTable
            sites={sites}
            filtered={filtered}
            onClearFilters={clearFilters}
            onToggleActive={handleToggleActive}
            togglingIds={togglingIds}
            onEdit={openEdit}
            onDelete={openDelete}
            onOpenNotes={openNotes}
          />
          {total > 0 && (
            <Pagination
              label="站点列表分页"
              page={state.page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              pageSizeOptions={SITES_PAGE_SIZE_OPTIONS}
              onPageSizeChange={setPageSize}
            />
          )}
        </div>
      )}
      <SiteFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        site={formSite}
        onCloseAutoFocus={restoreFocus}
      />
      <SiteDeleteDialog
        site={deleteSite}
        open={deleteSite !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteSite(null)
        }}
        onCloseAutoFocus={restoreFocus}
      />
      <NotesDialog
        open={notesSite !== null}
        onOpenChange={(next) => {
          if (!next) closeNotes()
        }}
        title={`备注 · ${notesSite?.name ?? ''}`}
        description="查看该站点的完整备注"
        content={notesSite?.notes ?? null}
        onCloseAutoFocus={restoreNotesFocus}
      />
    </div>
  )
}
