import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SiteRow } from '@/api'
import { sitesQueryKey, updateSite } from '@/api'
import { ApiError } from '@/api/client'
import { SITE_BATCH_DELETE_MAX_ITEMS } from '@loom/contracts/sites'
import { SiteAccountsDialog } from '@/components/sites/SiteAccountsDialog'
import { SiteBatchBar } from '@/components/sites/SiteBatchBar'
import { SiteBatchDeleteDialog } from '@/components/sites/SiteBatchDeleteDialog'
import { SiteCategoryGroups } from '@/components/sites/SiteCategoryGroups'
import { SiteDeleteDialog } from '@/components/sites/SiteDeleteDialog'
import { SiteFormDialog } from '@/components/sites/SiteFormDialog'
import { SiteGroupsSkeleton } from '@/components/sites/SiteGroupsSkeleton'
import { SiteTable, SITE_TABLE_COLUMNS } from '@/components/sites/SiteTable'
import { SiteToolbar } from '@/components/sites/SiteToolbar'
import {
  describeFavoriteOrderError,
  describeSiteAuxErrorTitle,
  describeSiteError,
} from '@/components/sites/site-errors'
import { shouldRestoreFavoriteStarFocus } from '@/components/sites/site-focus'
import {
  createSelection,
  exitsActiveFilter,
  reconcileSelection,
  removeSelected,
  removeSelectedAfterToggle,
  resolveSelection,
  togglePage,
  toggleSite,
  updateSelectedAfterEdit,
  type SiteSelection,
  type SiteSelectionConditions,
} from '@/components/sites/site-selection'
import {
  notifyFavoriteOrderConflicted,
  notifyFavoriteOrderFailed,
  notifyFavoriteOrderRefreshFailed,
  notifyFavoriteOrderSaved,
  notifySiteFavoriteFailed,
  notifySiteFavorited,
  notifySiteToggled,
  notifySiteToggleFailed,
  notifySiteUnfavorited,
} from '@/components/sites/site-toast'
import {
  SITES_DEFAULT_PAGE_SIZE,
  SITES_PAGE_SIZE_OPTIONS,
  hasActiveFilters,
  toSiteListFilters,
} from '@/components/sites/site-list-query'
import {
  resolveFavoriteDisplayIds,
  resolveFavoriteSortState,
  type FavoriteSortState,
} from '@/components/sites/site-favorite-order'
import { saveFavoriteOrder } from '@/components/sites/site-favorite-order-sync'
import { pickFavoriteSites } from '@/components/sites/site-groups'
import { useSiteAllSites } from '@/components/sites/use-site-all'
import { useSiteFavorites } from '@/components/sites/use-site-favorites'
import { useSiteList } from '@/components/sites/use-site-list'
import { useSiteToolbarOptions } from '@/components/sites/use-site-toolbar-options'
import { useSiteView } from '@/components/sites/use-site-view'
import { toggleSiteFavorite } from '@/components/sites/site-favorite-toggle'
import { usePendingIds } from '@/components/shared/use-pending-ids'
import { shouldRestoreLayoutFocus } from '@/components/sites/site-focus'
import { NotesDialog } from '@/components/shared/NotesDialog'
import { Pagination } from '@/components/shared/Pagination'
import { ListFillSkeleton } from '@/components/shared/ListFillSkeleton'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { createRetryGroup } from '@/components/shared/retry-group'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import {
  TABLE_FILL_BODY_CLASS,
  TABLE_FILL_PAGE_CLASS,
  TABLE_FILL_SLOT_CLASS,
  tableFillsViewport,
} from '@/components/shared/list-layout'
import { useDialogFocus } from '@/components/shared/use-dialog-focus'
import { useNotesDialog } from '@/components/shared/use-notes-dialog'
import { listPageLoading, searchDebouncePending } from '@/components/shared/use-list-query'
import { focusFirstVisible } from '@/lib/focus'
import { cn } from '@/lib/utils'
import { useMediaQuery } from '@/lib/use-media-query'

/** 与 Tailwind 的 lg 断点一致（64rem = 1024px）：以下只显示卡片，及以上显示所选视图。 */
const DESKTOP_LAYOUT_QUERY = '(min-width: 64rem)'

/** 启用开关一次切换的载荷。 */
interface ToggleActiveVariables {
  site: SiteRow
  /** 切换后的启用状态。 */
  active: boolean
}

/** 收藏星标一次切换的载荷。 */
interface FavoriteToggleVariables {
  site: SiteRow
  /** true 加入常用，false 取消常用。 */
  favorite: boolean
}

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
    setSearchComposing,
    setCategory,
    setActive,
    setPage,
    setPageSize,
    clearFilters,
    query,
  } = useSiteList({ enabled: view === 'table' })
  const { categories, categoriesFailed, categoriesRetrying, retryCategories } =
    useSiteToolbarOptions()
  // 卡片筛选不含分页；按筛选字段本身保持引用稳定，既作缓存键也作卡片列表的重试范围。
  const { q, category, active } = state
  const cardFilters = useMemo(
    () => toSiteListFilters({ q, category, active }),
    [q, category, active],
  )
  // 卡片视图整表加载使用内容筛选键：React Query 按内容序列化缓存键，翻页/改每页条数不会触发整表重取。
  const cardQuery = useSiteAllSites({ filters: cardFilters, enabled: view === 'card' })
  // 两个列表各有独立重试范围：表格跟随完整查询条件（含分页），卡片跟随不含分页的筛选内容。
  // 只有当前视图的主列表参与错误展示与重试，未启用视图的旧错误或在途状态不影响当前视图。
  const tableRetry = useQueryRetry(query, state)
  const cardRetry = useQueryRetry(cardQuery, cardFilters)
  const activeListRetry = view === 'card' ? cardRetry : tableRetry
  const listFailed = activeListRetry.showError
  const cardSites = cardQuery.data?.sites ?? []
  const cardTotal = cardQuery.data?.total ?? 0

  const sites = query.data?.sites ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? SITES_DEFAULT_PAGE_SIZE
  const filtered = hasActiveFilters(state)
  // 卡片视图只在首次整表加载期间显示加载态；表格沿用页码回落前的加载判定。
  const loading = view === 'card' ? cardQuery.isPending : listPageLoading(query, sites, total)
  // 桌面表格视图加载中或有数据时启用填满视口的布局（见 list-layout.ts）；
  // 卡片视图（含站点页的桌面卡片）保持整页滚动，不受影响。
  const fill = tableFillsViewport({
    isError: listFailed,
    loading,
    total: query.data?.total,
    tableView: view === 'table',
  })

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
  const createButtonRef = useRef<HTMLButtonElement | null>(null)
  // 状态驱动的对话框没有触发器，Radix 关闭后不会自动恢复焦点：打开前记下当前焦点，
  // 关闭后归还；原元素随行删除/列表刷新消失时退回新建按钮。
  const { captureOpener, restoreFocus } = useDialogFocus(createButtonRef)

  // 批量删除确认框：每次打开递增序号作为 key，重新挂载让它以当时的勾选为本轮快照。
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)
  const [batchDeleteSeq, setBatchDeleteSeq] = useState(0)
  // 操作栏的删除按钮；确认框关闭后焦点回到这里，全部成功后操作栏已消失则退回新建按钮。
  const batchDeleteButtonRef = useRef<HTMLButtonElement | null>(null)

  // 勾选状态：与查询条件（不含页码与每页条数）一起保存，条件对不上时视为没有勾选，
  // 翻页和改变每页条数保留跨页勾选；搜索取输入框现值，防抖提交前旧勾选就已失效。
  const selectionConditions = useMemo<SiteSelectionConditions>(
    () => ({ q: searchInput.trim(), category: state.category, active: state.active }),
    [searchInput, state.category, state.active],
  )
  const [selection, setSelection] = useState<SiteSelection>(() =>
    createSelection(selectionConditions),
  )
  // 条件变化时真正清空旧选择，避免切回原条件后旧选择重新出现；翻页不受影响。
  const reconciledSelection = reconcileSelection(selection, selectionConditions)
  if (reconciledSelection !== selection) {
    setSelection(reconciledSelection)
  }
  const selectedItems = resolveSelection(selection, selectionConditions)
  const selectedIds = useMemo(() => new Set(selectedItems.map((item) => item.id)), [selectedItems])
  // 防抖间隙里列表还是旧结果：忽略行勾选与表头全选，让选择保持为空，避免勾出
  // 一份绑定到未提交搜索词、防抖提交后被勾的行已不在新结果里的选择。
  const searchGap = searchDebouncePending(searchInput, state.q)
  // 表格视图是否可见：窄屏或手动切卡片时在渲染期强制清空勾选（见下方判断）。
  const tableVisible = view === 'table'
  // 表头勾选框；「取消选择」后焦点回到这里。
  const headerCheckboxRef = useRef<HTMLButtonElement | null>(null)

  // 离开表格视图（手动切卡片或缩屏）时清空勾选，并关闭未提交的批量删除确认框，
  // 不留下可执行的陈旧快照；切回表格不恢复旧选择。卡片与窄屏不提供多选。
  // 与条件失效一样在渲染期同步处理，避免闪出一帧带着旧勾选的操作栏。
  const previousTableVisibleRef = useRef(tableVisible)
  if (previousTableVisibleRef.current !== tableVisible) {
    previousTableVisibleRef.current = tableVisible
    if (!tableVisible) {
      setBatchDeleteOpen(false)
      setSelection((current) => createSelection(current.conditions))
    }
  }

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
  // 账号清单弹窗与备注弹窗同一套状态机：页面持有，记录触发按钮并在关闭后还原焦点。
  const {
    target: accountsSite,
    openNotes: openAccounts,
    closeNotes: closeAccounts,
    restoreNotesFocus: restoreAccountsFocus,
  } = useNotesDialog<SiteRow>(createButtonRef)

  const dialogOpen =
    formOpen ||
    deleteSite !== null ||
    notesSite !== null ||
    accountsSite !== null ||
    batchDeleteOpen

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

  // ---- 表格多选与批量删除 ----

  const handleToggleSite = (site: SiteRow) => {
    setSelection((current) =>
      toggleSite(current, site, selectionConditions, { allowNew: !searchGap }),
    )
  }

  const handleTogglePage = (select: boolean) => {
    setSelection((current) =>
      togglePage(current, sites, select, selectionConditions, { allowNew: !searchGap }),
    )
  }

  const clearSelected = () => {
    // 操作栏随勾选消失，先把焦点移回表头勾选框（表格无数据时退回新建按钮）。
    focusFirstVisible(headerCheckboxRef.current, createButtonRef.current)
    setSelection(createSelection(selectionConditions))
  }

  // 单条删除成功后把该记录移出勾选。
  const handleSingleDeleted = (id: number) => {
    setSelection((current) => removeSelected(current, id, selectionConditions))
  }

  // 编辑成功后同步勾选：更新名称与网址快照；记录退出当前筛选时移出勾选。
  const handleSiteUpdated = (site: SiteRow) => {
    setSelection((current) => updateSelectedAfterEdit(current, site, selectionConditions))
  }

  const openBatchDelete = () => {
    // 超过单次批量上限时操作栏已拦截；这里兜底，保证不发注定失败的请求。
    if (selectedItems.length > SITE_BATCH_DELETE_MAX_ITEMS) return
    setBatchDeleteSeq((seq) => seq + 1)
    setBatchDeleteOpen(true)
  }

  const restoreBatchDeleteFocus = (event: Event) => {
    event.preventDefault()
    focusFirstVisible(batchDeleteButtonRef.current, createButtonRef.current)
  }

  // 启用开关：请求由页面统一发出；进行中忽略重复切换，结果统一用右下角 toast 提示。
  const toggling = usePendingIds()

  const toggleMutation = useMutation({
    mutationFn: async ({ site, active }: ToggleActiveVariables) => {
      await updateSite(site.id, { is_active: active })
      // 当前状态筛选会让这一行在刷新后消失时，先移焦点到新建按钮，避免焦点落空。
      if (exitsActiveFilter(state.active, active)) {
        focusFirstVisible(createButtonRef.current)
      }
      await queryClient.invalidateQueries({ queryKey: sitesQueryKey })
    },
    onSuccess: (_data, variables) => {
      notifySiteToggled(variables.site.name, variables.active)
      // 当前启用状态筛选会让这一行在刷新后消失时，把它移出勾选，
      // 避免已不可见的记录仍留在勾选里被批量删除（焦点处理在 mutationFn 中）。
      setSelection((current) =>
        removeSelectedAfterToggle(
          current,
          variables.site.id,
          variables.active,
          selectionConditions,
        ),
      )
    },
    onError: (error: unknown, variables) => {
      notifySiteToggleFailed(
        variables.site.name,
        variables.active,
        describeSiteError(error, '操作失败'),
      )
    },
    onSettled: (_data, _error, variables) => {
      toggling.release(variables.site.id)
    },
  })

  const handleToggleActive = (site: SiteRow) => {
    if (toggling.idsRef.current.has(site.id)) return
    toggling.acquire(site.id)
    toggleMutation.mutate({ site, active: !site.is_active })
  }

  // 常用站点：页面级单实例查询，两个视图的星标共用同一份缓存；
  // 未知（加载中/失败）时星标不可操作，不把未知当作全未收藏。
  const favoritesQuery = useSiteFavorites()
  const favoritesRetry = useQueryRetry(favoritesQuery)
  // 查询失败或失败后的手动重试尚未成功：缓存可能已过期，但仍照常展示，
  // 只锁定收藏与排序操作（showError 覆盖这两段；普通后台刷新不触发锁定）。
  const favoritesFailed = favoritesRetry.showError
  const favoriteSiteIds = favoritesQuery.data?.siteIds
  const favoriteIdsSet = useMemo(() => new Set(favoriteSiteIds ?? []), [favoriteSiteIds])

  const favoriting = usePendingIds()
  // 记录触发收藏操作的星标元素：取消常用使常用分组卡片卸载时，把焦点还给同站点仍存留的星标。
  const favoriteStarRef = useRef<{ siteId: number; element: Element } | null>(null)

  // 收藏切换：服务端成功后精确失效并等待常用站点查询重取（不直接采用写接口返回
  // 的快照，避免并发切换或旧 GET 乱序返回时过期快照覆盖新状态）；
  // 单纯星标变更只改收藏键，不失效站点列表，避免重新拉取整套分页。
  const favoriteMutation = useMutation({
    mutationFn: ({ site, favorite }: FavoriteToggleVariables) =>
      toggleSiteFavorite(queryClient, site.id, favorite),
    onSuccess: (_data, variables) => {
      if (variables.favorite) notifySiteFavorited(variables.site.name)
      else notifySiteUnfavorited(variables.site.name)
    },
    onError: (error: unknown, variables) => {
      notifySiteFavoriteFailed(
        variables.site.name,
        variables.favorite,
        describeSiteError(error, '操作失败'),
      )
    },
    onSettled: (_data, _error, variables) => {
      favoriting.release(variables.site.id)
      // 焦点恢复等重渲染完成后再判断：此时常用分组卡片已卸载、同站点星标已重新就位。
      const recorded = favoriteStarRef.current
      if (recorded?.siteId !== variables.site.id) return
      favoriteStarRef.current = null
      window.setTimeout(() => {
        if (!shouldRestoreFavoriteStarFocus(recorded.element, document.activeElement)) return
        document
          .querySelector<HTMLButtonElement>(`[data-site-favorite="${variables.site.id}"]`)
          ?.focus()
      }, 0)
    },
  })

  const handleToggleFavorite = (site: SiteRow) => {
    if (favoriting.idsRef.current.has(site.id)) return
    // 排序保存期间或常用站点查询失败/重试未成功时星标整体不可操作（渲染层已
    // aria-disabled，这里兜底拦截）。
    if (favoriteLocked) return
    favoriting.acquire(site.id)
    const activeElement = document.activeElement
    favoriteStarRef.current = activeElement ? { siteId: site.id, element: activeElement } : null
    favoriteMutation.mutate({ site, favorite: !favoriteIdsSet.has(site.id) })
  }

  // ---- 常用站点拖拽排序：乐观顺序 + 服务端校验 ----
  // 拖动确认后先按新顺序渲染（pendingOrder）。锁与展示分开演进：
  // - 写请求被拒绝（含 409）：onWriteRejected 在收到 PUT 错误时立即撤下预览并
  //   提示一次（不等校准），展示回落到缓存里最近可信的服务端顺序；校准 GET 由
  //   saveFavoriteOrder 继续等待，mutation 结算前 isPending 保持，锁不会提前释放。
  // - 写成功但校准重取失败：查询保持真实错误态（页面错误提示提供只读 GET 重试），
  //   refreshFailedOrder 按刚保存的顺序临时展示；重试或后台重取一旦成功，查询
  //   回到成功态，临时顺序随即撤下，期间不允许基于不确定顺序发起新写请求。
  const [pendingOrder, setPendingOrder] = useState<number[] | null>(null)
  const [refreshFailedOrder, setRefreshFailedOrder] = useState<number[] | null>(null)

  // 当前筛选下可见的常用站点数：少于完整集合说明有常用站点被隐藏，禁止排序。
  const displayedFavoriteCount = useMemo(
    () => pickFavoriteSites(cardSites, favoriteSiteIds ?? []).length,
    [cardSites, favoriteSiteIds],
  )

  const reorderMutation = useMutation({
    mutationFn: ({ expected, next }: { expected: number[]; next: number[] }) =>
      saveFavoriteOrder(queryClient, expected, next, {
        // 写请求被拒绝：此刻立即撤下未保存预览并给出对应提示（只提示一次），
        // 校准在后台继续；mutation 在 saveFavoriteOrder 内等待校准完成才结算，
        // 锁保持到校准结束。
        onWriteRejected: (error) => {
          setPendingOrder(null)
          if (error instanceof ApiError && error.code === 'favorite_conflict') {
            notifyFavoriteOrderConflicted()
          } else {
            notifyFavoriteOrderFailed(describeFavoriteOrderError(error))
          }
        },
      }),
    onSuccess: (result) => {
      // saveFavoriteOrder 返回前已完成失效重取；撤下预览即回到服务端最新顺序。
      setPendingOrder(null)
      if (result.outcome === 'refresh-failed') {
        // 已保存但刷新失败：查询保持错误态（错误提示提供只读 GET 重试），界面暂按
        // 刚保存的顺序展示，不把写请求快照写进缓存——那会把错误态翻回成功态、
        // 吞掉重试入口；查询回到成功态时由下方 effect 自动撤下临时顺序。
        setRefreshFailedOrder(result.savedOrder)
        notifyFavoriteOrderRefreshFailed()
      } else {
        notifyFavoriteOrderSaved()
      }
    },
  })

  // 刷新失败期间的临时顺序只保留到查询恢复成功为止：只读重试或后台重取一旦
  // 成功，服务端数据就位，撤下临时顺序，错误提示随查询恢复一起消失。
  const favoritesReady = favoritesQuery.isSuccess
  useEffect(() => {
    if (refreshFailedOrder !== null && favoritesReady) setRefreshFailedOrder(null)
  }, [refreshFailedOrder, favoritesReady])

  // 排序保存全流程（提交 → 校准 → 必要时等待只读重试刷新）完成前，手柄与星标
  // 整体不可操作：展示顺序还不确定（预览、校准中或仅临时展示）时不得再次写入。
  const orderSaving =
    pendingOrder !== null || reorderMutation.isPending || refreshFailedOrder !== null

  // 收藏与排序操作共用一把锁：排序保存流程未结束，或常用站点查询失败/重试未成功
  // （缓存可能过期）。锁只拦截操作，不清缓存、不改变已展示的收藏与顺序。
  const favoriteLocked = orderSaving || favoritesFailed

  const favoriteSortState = useMemo<FavoriteSortState | undefined>(() => {
    if (!favoriteSiteIds) return undefined
    return resolveFavoriteSortState({
      favoriteIds: favoriteSiteIds,
      displayedCount: displayedFavoriteCount,
      saving: favoriteLocked,
      toggling: favoriting.ids.size > 0,
    })
  }, [favoriteSiteIds, favoriteLocked, displayedFavoriteCount, favoriting.ids])

  // 展示顺序只在集合未变时采用乐观预览或刷新失败的临时顺序；集合有增删（并发
  // 切换、其他端同步）时退回最新服务端集合与顺序，避免丢新增项、保留已取消的
  // 实心星或诱发误收藏。刷新失败的临时顺序优先于不会并存的保存预览。
  const favoriteDisplayIds = useMemo(
    () => resolveFavoriteDisplayIds(refreshFailedOrder ?? pendingOrder, favoriteSiteIds),
    [refreshFailedOrder, pendingOrder, favoriteSiteIds],
  )

  const handleReorderFavorites = (nextIds: number[], expectedIds: number[]) => {
    // 有星标切换未完成、排序流程未结束（保存、校准、刷新失败重试期）或常用站点查询
    // 失败/重试未成功时不开起新的保存：展示集合或顺序还不可信。正常路径下手柄已
    // 禁用，这里兜底拦截同步触发的提交。
    if (favoriteLocked || favoriting.idsRef.current.size > 0) return
    setPendingOrder(nextIds)
    reorderMutation.mutate({ expected: expectedIds, next: nextIds })
  }

  const auxErrorTitle = describeSiteAuxErrorTitle({
    categoriesFailed,
    favoritesFailed,
    favoritesRefreshFailed: refreshFailedOrder !== null,
  })
  // 当前错误区域负责当前视图主列表与辅助项（分类筛选、常用站点）：只触发失败且
  // 未在重试中的项；未启用视图的列表不参与。重试只重新读取数据，不重复提交排序。
  const retryGroup = createRetryGroup([
    { failed: listFailed, retrying: activeListRetry.retrying, retry: activeListRetry.retry },
    { failed: categoriesFailed, retrying: categoriesRetrying, retry: retryCategories },
    { failed: favoritesFailed, retrying: favoritesRetry.retrying, retry: favoritesRetry.retry },
  ])

  return (
    <div
      className={cn('w-full', fill && TABLE_FILL_PAGE_CLASS)}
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
        onSearchCompositionChange={setSearchComposing}
        category={state.category}
        onCategoryChange={setCategory}
        active={state.active}
        onActiveChange={setActive}
        categories={categories}
        onCreate={openCreate}
        createButtonRef={createButtonRef}
        view={view}
        onViewChange={selectView}
        desktopLayout={desktopLayout}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {totalAnnouncement}
      </p>
      {/* 当前视图的主列表失败时只显示整块错误；辅助项（分类筛选、常用站点）失败时
          在工具栏外、列表上方给一条紧凑提示并保留可用内容。两者同时失败只有一个块，
          重试只发给失败且未在重试中的项；常用站点顺序已保存但刷新失败沿用只读重试。 */}
      {listFailed ? (
        <QueryErrorState
          title="站点列表加载失败。"
          description="请检查网络后重试。"
          onRetry={retryGroup.retry}
          retrying={retryGroup.retrying}
        />
      ) : auxErrorTitle ? (
        <QueryErrorState
          variant="compact"
          title={auxErrorTitle}
          onRetry={retryGroup.retry}
          retrying={retryGroup.retrying}
          className="mb-4 shrink-0"
        />
      ) : null}
      {listFailed ? null : view === 'card' ? (
        loading ? (
          // 卡片视图加载骨架：分类分组的样子，没有分页占位。
          <SiteGroupsSkeleton />
        ) : (
          <div
            className={cn(
              'animate-in fade-in-0 duration-200 transition-opacity',
              cardQuery.isFetching && 'opacity-65',
            )}
          >
            <SiteCategoryGroups
              sites={cardSites}
              favoriteIds={favoriteSiteIds}
              favoriteDisplayIds={favoriteDisplayIds}
              favoriteSort={favoriteSortState}
              onReorderFavorites={handleReorderFavorites}
              favoritingIds={favoriting.ids}
              favoriteDisabled={favoriteLocked}
              onToggleFavorite={handleToggleFavorite}
              filtered={filtered}
              onClearFilters={clearFilters}
              onCreate={openCreate}
              onEdit={openEdit}
              onDelete={openDelete}
              onOpenAccounts={openAccounts}
            />
          </div>
        )
      ) : loading ? (
        // 表格视图加载骨架：只在桌面出现，没有窄屏卡片占位。
        <ListFillSkeleton columns={SITE_TABLE_COLUMNS} />
      ) : (
        <div
          className={cn(
            'animate-in fade-in-0 duration-200 transition-opacity',
            query.isFetching && 'opacity-65',
            fill && TABLE_FILL_BODY_CLASS,
          )}
        >
          <div className={cn(fill && TABLE_FILL_SLOT_CLASS)}>
            <SiteTable
              sites={sites}
              filtered={filtered}
              onClearFilters={clearFilters}
              onCreate={openCreate}
              selectedIds={selectedIds}
              onToggleSite={handleToggleSite}
              onTogglePage={handleTogglePage}
              headerCheckboxRef={headerCheckboxRef}
              onToggleActive={handleToggleActive}
              togglingIds={toggling.ids}
              // 收藏数据未就绪时传 undefined：星标进入不可操作的未知态。
              favoriteIds={favoriteSiteIds === undefined ? undefined : favoriteIdsSet}
              favoritingIds={favoriting.ids}
              favoriteDisabled={favoriteLocked}
              onToggleFavorite={handleToggleFavorite}
              onEdit={openEdit}
              onDelete={openDelete}
              onOpenNotes={openNotes}
              onOpenAccounts={openAccounts}
            />
          </div>
          {total > 0 && (
            <Pagination
              label="站点列表分页"
              page={state.page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              pageSizeOptions={SITES_PAGE_SIZE_OPTIONS}
              onPageSizeChange={setPageSize}
              className="shrink-0"
              reserveCenterSpace
            />
          )}
        </div>
      )}
      {/* 批量操作栏：放在动画容器之外，transform 会让 fixed 失效；
          勾选只在表格视图产生，操作栏随之只在有勾选时出现。当前主列表失败（含错误块
          重试期间）时表格已被整块错误替换，操作栏不渲染，避免对看不见的行执行批量
          删除；勾选状态本身保留，列表恢复后按原选择规则重新显示。 */}
      {!listFailed && selectedItems.length > 0 && (
        <SiteBatchBar
          count={selectedItems.length}
          onDelete={openBatchDelete}
          onClear={clearSelected}
          deleteButtonRef={batchDeleteButtonRef}
        />
      )}
      <SiteFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        site={formSite}
        onUpdated={handleSiteUpdated}
        onCloseAutoFocus={restoreFocus}
      />
      <SiteDeleteDialog
        site={deleteSite}
        open={deleteSite !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteSite(null)
        }}
        onDeleted={handleSingleDeleted}
        onCloseAutoFocus={restoreFocus}
      />
      <SiteBatchDeleteDialog
        key={batchDeleteSeq}
        open={batchDeleteOpen}
        onOpenChange={(next) => {
          if (!next) setBatchDeleteOpen(false)
        }}
        items={selectedItems}
        onAllDeleted={() => setSelection(createSelection(selectionConditions))}
        onCloseAutoFocus={restoreBatchDeleteFocus}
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
      <SiteAccountsDialog
        open={accountsSite !== null}
        onOpenChange={(next) => {
          if (!next) closeAccounts()
        }}
        site={accountsSite}
        onCloseAutoFocus={restoreAccountsFocus}
      />
    </div>
  )
}
