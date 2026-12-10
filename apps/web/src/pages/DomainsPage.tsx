import { useRef, useState } from 'react'
import type { DomainRow } from '@/api'
import { DomainCardList } from '@/components/domains/DomainCardList'
import { DomainDeleteDialog } from '@/components/domains/DomainDeleteDialog'
import { DomainFormDialog } from '@/components/domains/DomainFormDialog'
import { DomainPagination } from '@/components/domains/DomainPagination'
import { DomainTable } from '@/components/domains/DomainTable'
import { DomainToolbar } from '@/components/domains/DomainToolbar'
import { DOMAINS_PAGE_SIZE, hasActiveFilters } from '@/components/domains/domain-list-query'
import { useDomainList } from '@/components/domains/use-domain-list'
import { focusFirstVisible } from '@/lib/focus'
import { useGlobalLoading } from '@/stores/loading'
import { Button } from '@/components/ui/button'

export default function DomainsPage() {
  const {
    state,
    searchInput,
    setSearchInput,
    setStatus,
    setTag,
    setSort,
    setPage,
    clearFilters,
    query,
  } = useDomainList()

  const domains = query.data?.domains ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? DOMAINS_PAGE_SIZE
  const filtered = hasActiveFilters(state)
  // 页码超出总页数时先保持加载态，等待回落到最后一页，避免闪出错误的空状态。
  const correctingPage = domains.length === 0 && total > 0
  const loading = !query.isError && (query.isPending || correctingPage)
  useGlobalLoading(loading)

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

  // 状态驱动的对话框没有触发器，Radix 关闭后不会自动恢复焦点，这里手动恢复。
  const restoreFocus = (event: Event) => {
    event.preventDefault()
    // 跨断点后原操作按钮可能隐藏，退回新建按钮。
    focusFirstVisible(openerRef.current, createButtonRef.current)
  }

  return (
    <div className="w-full">
      <DomainToolbar
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        status={state.status}
        onStatusChange={setStatus}
        tag={state.tag}
        onTagChange={setTag}
        sort={state.sort}
        order={state.order}
        onSortChange={setSort}
        onCreate={openCreate}
        createButtonRef={createButtonRef}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {query.data ? `共 ${total} 条域名` : ''}
      </p>
      {query.isError ? (
        <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <span>域名列表加载失败。</span>
          <Button type="button" variant="link" onClick={() => void query.refetch()}>
            重试
          </Button>
        </div>
      ) : loading ? (
        <div className="min-h-64" aria-busy="true" />
      ) : (
        <div className="animate-in fade-in-0 duration-200">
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
          <div className="hidden lg:block">
            <DomainTable
              domains={domains}
              onEdit={openEdit}
              onDelete={openDelete}
              onCreateFrom={openCreateFrom}
              filtered={filtered}
              onClearFilters={clearFilters}
              fallbackFocusRef={createButtonRef}
            />
          </div>
          {total > 0 && (
            <DomainPagination
              page={state.page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
            />
          )}
        </div>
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
        onCloseAutoFocus={restoreFocus}
      />
      <DomainDeleteDialog
        domain={deleteDomain}
        open={deleteDomain !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteDomain(null)
        }}
        onCloseAutoFocus={restoreFocus}
      />
    </div>
  )
}
