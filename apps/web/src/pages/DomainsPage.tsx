import { useMemo, useRef, useState } from 'react'
import { DOMAIN_BATCH_DELETE_MAX_ITEMS } from '@loom/contracts/domains'
import type { DomainRow } from '@/api'
import { DomainBatchBar } from '@/components/domains/DomainBatchBar'
import { DomainBatchDeleteDialog } from '@/components/domains/DomainBatchDeleteDialog'
import { DomainCardList } from '@/components/domains/DomainCardList'
import { DomainCardListSkeleton } from '@/components/domains/DomainCardListSkeleton'
import { DomainDeleteDialog } from '@/components/domains/DomainDeleteDialog'
import { DomainFormDialog } from '@/components/domains/DomainFormDialog'
import { DomainTable, DOMAIN_TABLE_COLUMNS } from '@/components/domains/DomainTable'
import { DomainToolbar } from '@/components/domains/DomainToolbar'
import {
  DOMAINS_DEFAULT_PAGE_SIZE,
  DOMAINS_PAGE_SIZE_OPTIONS,
  hasActiveFilters,
} from '@/components/domains/domain-list-query'
import {
  createSelection,
  removeSelected,
  resolveSelection,
  reconcileSelection,
  updateSelectedAfterEdit,
  toggleDomain,
  togglePage,
  type DomainSelection,
  type SelectionConditions,
} from '@/components/domains/domain-selection'
import { useDomainList } from '@/components/domains/use-domain-list'
import { useDomainToolbarOptions } from '@/components/domains/use-domain-toolbar-options'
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
import { listPageLoading, searchDebouncePending } from '@/components/shared/use-list-query'
import { focusFirstVisible } from '@/lib/focus'
import { cn } from '@/lib/utils'

export default function DomainsPage() {
  const {
    state,
    searchInput,
    setSearchInput,
    setStatus,
    setTag,
    setSite,
    setSort,
    setPage,
    setPageSize,
    clearFilters,
    query,
  } = useDomainList()
  const {
    tags,
    sites,
    tagsFailed,
    sitesFailed,
    tagsRetrying,
    sitesRetrying,
    retryTags,
    retrySites,
  } = useDomainToolbarOptions()
  // 查询范围即当前条件对象，随筛选、分页、排序与搜索变化：旧范围的重试收尾不会影响新范围的状态。
  const listRetry = useQueryRetry(query, state)
  const listFailed = listRetry.showError

  const candidateErrorTitle =
    tagsFailed && sitesFailed
      ? '标签与站点筛选加载失败。'
      : tagsFailed
        ? '标签筛选加载失败。'
        : sitesFailed
          ? '站点筛选加载失败。'
          : null
  // 当前错误区域负责列表与失败的候选：只要还有失败且未重试中的项就允许点击，
  // 点击只发给这些项；所有未恢复项都在重试中才显示整组忙碌并拦截。
  const retryGroup = createRetryGroup([
    { failed: listFailed, retrying: listRetry.retrying, retry: listRetry.retry },
    { failed: tagsFailed, retrying: tagsRetrying, retry: retryTags },
    { failed: sitesFailed, retrying: sitesRetrying, retry: retrySites },
  ])

  const domains = query.data?.domains ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? DOMAINS_DEFAULT_PAGE_SIZE
  const filtered = hasActiveFilters(state)
  // 页码超出总页数时先保持加载态，等待回落到最后一页，避免闪出错误的空状态。
  const loading = listPageLoading(query, domains, total)
  // 桌面表格视图加载中或有数据时启用填满视口的布局（见 list-layout.ts）。
  const fill = tableFillsViewport({
    isError: listFailed,
    loading,
    total: query.data?.total,
    tableView: true,
  })

  // 表单为谁打开：null + 关闭 = 没打开；null + 打开 = 新建；某个域名 = 编辑。
  const [formDomain, setFormDomain] = useState<DomainRow | null>(null)
  // “以此新建”的模板域名：打开新建表单时带入其域名与日期，关闭时清空。
  const [formTemplate, setFormTemplate] = useState<DomainRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  // 删除确认为哪个域名打开；null 表示关闭。
  const [deleteDomain, setDeleteDomain] = useState<DomainRow | null>(null)
  // 打开对话框时拥有焦点的元素，关闭后把焦点还给它；原元素随行删除/列表刷新消失时退回新建按钮。
  const openerRef = useRef<HTMLElement | null>(null)
  const createButtonRef = useRef<HTMLButtonElement | null>(null)

  // 勾选状态：与查询条件（不含页码）一起保存，条件对不上时视为没有勾选，翻页保留。
  // 搜索取输入框现值（与站点页一致）：开始输入的第一个字符就让旧勾选失效，不
  // 留着对着即将被替换的结果可用的操作栏；排序与方向不隐藏行，但变化时同样重置。
  const selectionConditions = useMemo<SelectionConditions>(
    () => ({
      q: searchInput.trim(),
      status: state.status,
      tag: state.tag,
      site: state.site,
      sort: state.sort,
      order: state.order,
    }),
    [searchInput, state.status, state.tag, state.site, state.sort, state.order],
  )
  const [selection, setSelection] = useState<DomainSelection>(() =>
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
  // 表头勾选框；“取消选择”后焦点回到这里。
  const headerCheckboxRef = useRef<HTMLButtonElement | null>(null)

  const handleToggleDomain = (domain: DomainRow) => {
    setSelection((current) =>
      toggleDomain(current, domain, selectionConditions, { allowNew: !searchGap }),
    )
  }

  const handleTogglePage = (select: boolean) => {
    setSelection((current) =>
      togglePage(current, domains, select, selectionConditions, { allowNew: !searchGap }),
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

  const captureOpener = () => {
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
  }

  const openCreate = () => {
    captureOpener()
    setFormDomain(null)
    setFormOpen(true)
  }

  const openEdit = (domain: DomainRow) => {
    captureOpener()
    setFormDomain(domain)
    setFormOpen(true)
  }

  const openCreateFrom = (domain: DomainRow) => {
    captureOpener()
    setFormDomain(null)
    setFormTemplate(domain)
    setFormOpen(true)
  }

  const openDelete = (domain: DomainRow) => {
    captureOpener()
    setDeleteDomain(domain)
  }

  // 批量删除确认框：每次打开递增序号作为 key，重新挂载让它以当时的勾选为本轮目标。
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)
  const [batchDeleteSeq, setBatchDeleteSeq] = useState(0)
  // 操作栏的删除按钮；确认框关闭后焦点回到这里，全部成功后操作栏已消失则退回新建按钮。
  const batchDeleteButtonRef = useRef<HTMLButtonElement | null>(null)

  const openBatchDelete = () => {
    // 超过单次批量上限时操作栏已拦截；这里兜底，保证不发注定失败的请求。
    if (selectedItems.length > DOMAIN_BATCH_DELETE_MAX_ITEMS) return
    setBatchDeleteSeq((seq) => seq + 1)
    setBatchDeleteOpen(true)
  }

  const restoreBatchDeleteFocus = (event: Event) => {
    event.preventDefault()
    focusFirstVisible(batchDeleteButtonRef.current, createButtonRef.current)
  }

  // 状态驱动的对话框没有触发器，Radix 关闭后不会自动恢复焦点，这里手动恢复。
  const restoreFocus = (event: Event) => {
    event.preventDefault()
    // 跨断点后原操作按钮可能隐藏，退回新建按钮。
    focusFirstVisible(openerRef.current, createButtonRef.current)
  }

  return (
    <div className={cn('w-full', fill && TABLE_FILL_PAGE_CLASS)}>
      <DomainToolbar
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        status={state.status}
        onStatusChange={setStatus}
        tag={state.tag}
        onTagChange={setTag}
        site={state.site}
        onSiteChange={setSite}
        sort={state.sort}
        order={state.order}
        onSortChange={setSort}
        tags={tags}
        sites={sites}
        onCreate={openCreate}
        createButtonRef={createButtonRef}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {query.data ? `共 ${total} 条域名` : ''}
      </p>
      {listFailed ? (
        <QueryErrorState
          title="域名列表加载失败。"
          description="请检查网络后重试。"
          onRetry={retryGroup.retry}
          retrying={retryGroup.retrying}
        />
      ) : candidateErrorTitle ? (
        <QueryErrorState
          variant="compact"
          title={candidateErrorTitle}
          onRetry={retryGroup.retry}
          retrying={retryGroup.retrying}
          className="mb-4 shrink-0"
        />
      ) : null}
      {listFailed ? null : loading ? (
        // 列表加载骨架屏：镜像真实内容的结构（窄屏卡片、桌面表格、分页各就各位）。
        <ListFillSkeleton
          columns={DOMAIN_TABLE_COLUMNS}
          cardSkeleton={<DomainCardListSkeleton />}
        />
      ) : (
        <div className={cn('animate-in fade-in-0 duration-200', fill && TABLE_FILL_BODY_CLASS)}>
          <div className="lg:hidden">
            <DomainCardList
              domains={domains}
              onEdit={openEdit}
              onDelete={openDelete}
              onCreateFrom={openCreateFrom}
              filtered={filtered}
              onClearFilters={clearFilters}
            />
          </div>
          <div className={cn('hidden lg:block', fill && TABLE_FILL_SLOT_CLASS)}>
            <DomainTable
              domains={domains}
              selectedIds={selectedIds}
              onToggleDomain={handleToggleDomain}
              onTogglePage={handleTogglePage}
              headerCheckboxRef={headerCheckboxRef}
              onEdit={openEdit}
              onDelete={openDelete}
              onCreateFrom={openCreateFrom}
              filtered={filtered}
              onClearFilters={clearFilters}
              fallbackFocusRef={createButtonRef}
            />
          </div>
          {total > 0 && (
            <Pagination
              label="域名列表分页"
              page={state.page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              pageSizeOptions={DOMAINS_PAGE_SIZE_OPTIONS}
              onPageSizeChange={setPageSize}
              className="shrink-0"
              reserveCenterSpace
            />
          )}
        </div>
      )}
      {/* 批量操作栏：放在动画容器之外，transform 会让 fixed 失效。主列表失败（含错误块
          重试期间）时表格已被整块错误替换，操作栏不渲染，避免对看不见的行执行批量删除；
          勾选状态本身保留，列表恢复后按原选择规则重新显示。 */}
      {!listFailed && selectedItems.length > 0 && (
        <DomainBatchBar
          count={selectedItems.length}
          onDelete={openBatchDelete}
          onClear={clearSelected}
          deleteButtonRef={batchDeleteButtonRef}
        />
      )}
      <DomainFormDialog
        open={formOpen}
        onOpenChange={(next) => {
          // 关闭时清掉模板，保证下次普通“新建”是空表单。
          if (!next) setFormTemplate(null)
          setFormOpen(next)
        }}
        domain={formDomain}
        template={formTemplate}
        onUpdated={(domain) =>
          setSelection((current) => updateSelectedAfterEdit(current, domain, selectionConditions))
        }
        onCloseAutoFocus={restoreFocus}
      />
      <DomainDeleteDialog
        domain={deleteDomain}
        open={deleteDomain !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteDomain(null)
        }}
        onDeleted={handleSingleDeleted}
        onCloseAutoFocus={restoreFocus}
      />
      <DomainBatchDeleteDialog
        key={batchDeleteSeq}
        open={batchDeleteOpen}
        onOpenChange={(next) => {
          if (!next) setBatchDeleteOpen(false)
        }}
        items={selectedItems}
        onAllDeleted={() => setSelection(createSelection(selectionConditions))}
        onCloseAutoFocus={restoreBatchDeleteFocus}
      />
    </div>
  )
}
