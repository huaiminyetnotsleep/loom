import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SiteRow } from '@/api'
import { sitesQueryKey, updateSite } from '@/api'
import { SiteCardList } from '@/components/sites/SiteCardList'
import { SiteDeleteDialog } from '@/components/sites/SiteDeleteDialog'
import { SiteFormDialog } from '@/components/sites/SiteFormDialog'
import { SiteTable } from '@/components/sites/SiteTable'
import { SiteToolbar } from '@/components/sites/SiteToolbar'
import { describeSiteError } from '@/components/sites/site-errors'
import {
  SITES_DEFAULT_PAGE_SIZE,
  SITES_PAGE_SIZE_OPTIONS,
  hasActiveFilters,
} from '@/components/sites/site-list-query'
import { useSiteList } from '@/components/sites/use-site-list'
import { Pagination } from '@/components/shared/Pagination'
import { focusFirstVisible } from '@/lib/focus'
import { useGlobalLoading } from '@/stores/loading'
import { Button } from '@/components/ui/button'

/** 启用开关一次切换的载荷。 */
interface ToggleActiveVariables {
  site: SiteRow
  /** 切换后的启用状态。 */
  active: boolean
}

export default function SitesPage() {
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
  } = useSiteList()
  const queryClient = useQueryClient()

  const sites = query.data?.sites ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? SITES_DEFAULT_PAGE_SIZE
  const filtered = hasActiveFilters(state)
  // 页码超出总页数时先保持加载态，等待回落到最后一页，避免闪出错误的空状态。
  const correctingPage = sites.length === 0 && total > 0
  const loading = !query.isError && (query.isPending || correctingPage)
  useGlobalLoading(loading)

  // 表单为谁打开：null + 关闭 = 没打开；null + 打开 = 新建；某个站点 = 编辑。
  const [formSite, setFormSite] = useState<SiteRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  // 删除确认为哪个站点打开；null 表示关闭。
  const [deleteSite, setDeleteSite] = useState<SiteRow | null>(null)
  // 打开对话框时拥有焦点的元素，关闭后把焦点还给它；原元素随行删除/列表刷新消失时退回新建按钮。
  const openerRef = useRef<HTMLElement | null>(null)
  const createButtonRef = useRef<HTMLButtonElement | null>(null)

  const captureOpener = () => {
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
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

  // 启用开关：请求由页面统一发出；进行中忽略重复切换，结果用读屏播报，失败在工具栏下提示。
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<number>>(() => new Set())
  const [toggleError, setToggleError] = useState<string | null>(null)
  const [toggleAnnouncement, setToggleAnnouncement] = useState('')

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
      setToggleError(null)
      setToggleAnnouncement(
        variables.active ? `已启用 ${variables.site.name}` : `已停用 ${variables.site.name}`,
      )
    },
    onError: (error: unknown) => {
      setToggleError(describeSiteError(error, '操作失败'))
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
    setToggleError(null)
    setTogglingIds((prev) => new Set(prev).add(site.id))
    toggleMutation.mutate({ site, active: !site.is_active })
  }

  return (
    <div className="w-full">
      <SiteToolbar
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        category={state.category}
        onCategoryChange={setCategory}
        active={state.active}
        onActiveChange={setActive}
        onCreate={openCreate}
        createButtonRef={createButtonRef}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {toggleAnnouncement}
      </p>
      {toggleError && (
        <div role="alert" className="mb-4 text-sm text-destructive">
          {toggleError}
        </div>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {query.data ? `共 ${total} 个站点` : ''}
      </p>
      {query.isError ? (
        <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <span>站点列表加载失败。</span>
          <Button type="button" variant="link" onClick={() => void query.refetch()}>
            重试
          </Button>
        </div>
      ) : loading ? (
        <div className="min-h-64" aria-busy="true" />
      ) : (
        <div className="animate-in fade-in-0 duration-200">
          {/* 窄于 1024px 用卡片列表，1024px 及以上用表格；两种视图共用同一组分页与操作回调。 */}
          <div className="lg:hidden">
            <SiteCardList
              sites={sites}
              filtered={filtered}
              onClearFilters={clearFilters}
              onToggleActive={handleToggleActive}
              togglingIds={togglingIds}
              onEdit={openEdit}
              onDelete={openDelete}
              fallbackFocusRef={createButtonRef}
            />
          </div>
          <div className="hidden lg:block">
            <SiteTable
              sites={sites}
              filtered={filtered}
              onClearFilters={clearFilters}
              onToggleActive={handleToggleActive}
              togglingIds={togglingIds}
              onEdit={openEdit}
              onDelete={openDelete}
              fallbackFocusRef={createButtonRef}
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
    </div>
  )
}
