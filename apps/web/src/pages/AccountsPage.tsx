import { useRef, useState } from 'react'
import type { AccountRow } from '@/api'
import { AccountCardList } from '@/components/accounts/AccountCardList'
import { AccountCardListSkeleton } from '@/components/accounts/AccountCardListSkeleton'
import { AccountTable, ACCOUNT_TABLE_COLUMNS } from '@/components/accounts/AccountTable'
import { AccountToolbar } from '@/components/accounts/AccountToolbar'
import { AccountDeleteDialog } from '@/components/accounts/AccountDeleteDialog'
import { AccountFormDialog } from '@/components/accounts/AccountFormDialog'
import { useAccountToolbarOptions } from '@/components/accounts/use-account-toolbar-options'
import { useAccountToggle } from '@/components/accounts/use-account-toggle'
import {
  ACCOUNTS_DEFAULT_PAGE_SIZE,
  ACCOUNTS_PAGE_SIZE_OPTIONS,
  hasActiveFilters,
} from '@/components/accounts/account-list-query'
import { useAccountList } from '@/components/accounts/use-account-list'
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
import { listPageLoading } from '@/components/shared/use-list-query'
import { focusFirstVisible } from '@/lib/focus'
import { cn } from '@/lib/utils'
import { useMediaQuery } from '@/lib/use-media-query'

/** 与 Tailwind 的 lg 断点一致（64rem = 1024px）：以下用卡片列表，及以上用表格。 */
const DESKTOP_LAYOUT_QUERY = '(min-width: 64rem)'

/** 工具栏候选失败文案：同时失败的项合并成一条，都未失败返回 null。 */
function describeCandidateErrorTitle(
  tagsFailed: boolean,
  sitesFailed: boolean,
  emailsFailed: boolean,
): string | null {
  const failed: string[] = []
  if (tagsFailed) failed.push('标签')
  if (sitesFailed) failed.push('站点')
  if (emailsFailed) failed.push('邮箱')
  if (failed.length === 0) return null
  const last = failed[failed.length - 1]
  const earlier = failed.slice(0, -1)
  const names = earlier.length === 0 ? last : `${earlier.join('、')}与${last}`
  return `${names}筛选加载失败。`
}

export default function AccountsPage() {
  const {
    state,
    searchInput,
    setSearchInput,
    setTag,
    setSite,
    setEmail,
    setActive,
    setPage,
    setPageSize,
    clearFilters,
    query,
  } = useAccountList()
  const {
    tags,
    sites,
    emails,
    sitesLoaded,
    emailsLoaded,
    tagsFailed,
    sitesFailed,
    emailsFailed,
    tagsRetrying,
    sitesRetrying,
    emailsRetrying,
    retryTags,
    retrySites,
    retryEmails,
  } = useAccountToolbarOptions()
  // 查询范围即当前条件对象，随筛选、分页与搜索变化：旧范围的重试收尾不会影响新范围的状态。
  const listRetry = useQueryRetry(query, state)
  const listFailed = listRetry.showError
  const candidateErrorTitle = describeCandidateErrorTitle(tagsFailed, sitesFailed, emailsFailed)
  // 当前错误区域负责列表与失败的候选：只要还有失败且未重试中的项就允许点击，
  // 点击只发给这些项；所有未恢复项都在重试中才显示整组忙碌并拦截。
  const retryGroup = createRetryGroup([
    { failed: listFailed, retrying: listRetry.retrying, retry: listRetry.retry },
    { failed: tagsFailed, retrying: tagsRetrying, retry: retryTags },
    { failed: sitesFailed, retrying: sitesRetrying, retry: retrySites },
    { failed: emailsFailed, retrying: emailsRetrying, retry: retryEmails },
  ])

  // 断点监听只注册一次；两个列表都挂载，由这里告诉各自视图当前是否可见。
  const desktopLayout = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const accounts = query.data?.accounts ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? ACCOUNTS_DEFAULT_PAGE_SIZE
  const filtered = hasActiveFilters(state)
  const loading = listPageLoading(query, accounts, total)
  // 桌面表格视图加载中或有数据时启用填满视口的布局（见 list-layout.ts）。
  const fill = tableFillsViewport({
    isError: listFailed,
    loading,
    total: query.data?.total,
    tableView: true,
  })

  // 表单为谁打开：null + 关闭 = 没打开；null + 打开 = 新建（可带模板）；某个账号 = 编辑。
  const [formAccount, setFormAccount] = useState<AccountRow | null>(null)
  // 「以此新建」的模板账号：打开新建表单时带入其登录账号、邮箱、标签与密码库位置，关闭时清空。
  const [formTemplate, setFormTemplate] = useState<AccountRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  // 删除确认为哪个账号打开；null 表示关闭。
  const [deleteAccount, setDeleteAccount] = useState<AccountRow | null>(null)
  // 打开对话框时拥有焦点的元素，关闭后把焦点还给它；原元素随行删除/列表刷新消失时退回新建按钮。
  const openerRef = useRef<HTMLElement | null>(null)
  const createButtonRef = useRef<HTMLButtonElement | null>(null)
  // 工具栏「邮箱」筛选下拉的触发器；点击表格/卡片里的邮箱后把焦点移到它身上。
  const emailTriggerRef = useRef<HTMLButtonElement | null>(null)

  // 点表格/卡片里的邮箱：写入邮箱筛选（reducer 归一为小写并回到第 1 页），再把焦点
  // 移到工具栏的邮箱下拉。窄屏面板收起时触发器不可见，focus() 是空操作，焦点留在原地。
  const filterByEmail = (email: string) => {
    setEmail(email)
    emailTriggerRef.current?.focus()
  }

  const captureOpener = () => {
    const active = document.activeElement
    // 跨断点时原按钮可能已随视图隐藏，浏览器会把焦点挪到 body；不要把 body 当成回焦目标。
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null
  }

  const openCreate = () => {
    captureOpener()
    setFormAccount(null)
    setFormOpen(true)
  }

  // 启停开关：请求由页面统一发出，进行中同一行忽略重复触发。
  const { togglingIds, toggleActive } = useAccountToggle({
    fallbackFocusRef: createButtonRef,
    activeFilter: state.active,
  })

  const openEdit = (account: AccountRow) => {
    // 该行启停进行中不接受打开编辑，与表格/卡片上编辑按钮的拦截保持一致。
    if (togglingIds.has(account.id)) return
    captureOpener()
    setFormAccount(account)
    setFormOpen(true)
  }

  const openCreateFrom = (account: AccountRow) => {
    captureOpener()
    setFormAccount(null)
    setFormTemplate(account)
    setFormOpen(true)
  }

  const openDelete = (account: AccountRow) => {
    captureOpener()
    setDeleteAccount(account)
  }

  // 状态驱动的对话框没有触发器，Radix 关闭后不会自动恢复焦点，这里手动恢复。
  const restoreFocus = (event: Event) => {
    event.preventDefault()
    // 跨断点后原操作按钮可能隐藏，退回新建按钮。
    focusFirstVisible(openerRef.current, createButtonRef.current)
  }

  // 窄屏工具栏的「清除筛选」只清标签、站点、邮箱与状态，保留用户正在输入的搜索词。
  const clearFacetFilters = () => {
    setTag(null)
    setSite(null)
    setEmail(null)
    setActive('all')
  }

  return (
    <div className={cn('w-full', fill && TABLE_FILL_PAGE_CLASS)}>
      <AccountToolbar
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        tag={state.tag}
        onTagChange={setTag}
        site={state.site}
        onSiteChange={setSite}
        email={state.email}
        onEmailChange={setEmail}
        active={state.active}
        onActiveChange={setActive}
        onClearFilters={clearFacetFilters}
        tags={tags}
        sites={sites}
        emails={emails}
        sitesLoaded={sitesLoaded}
        emailsLoaded={emailsLoaded}
        onCreate={openCreate}
        createButtonRef={createButtonRef}
        emailTriggerRef={emailTriggerRef}
        desktopLayout={desktopLayout}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {query.data ? `共 ${total} 个账号` : ''}
      </p>
      {listFailed ? (
        <QueryErrorState
          title="账号列表加载失败。"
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
          columns={ACCOUNT_TABLE_COLUMNS}
          cardSkeleton={<AccountCardListSkeleton />}
        />
      ) : (
        <div className={cn('animate-in fade-in-0 duration-200', fill && TABLE_FILL_BODY_CLASS)}>
          {/* 窄于 lg（64rem）用卡片列表，lg 及以上用表格；两套视图共用同一组筛选、分页与操作回调。 */}
          <div className="lg:hidden">
            <AccountCardList
              accounts={accounts}
              filtered={filtered}
              onClearFilters={clearFilters}
              onToggleActive={toggleActive}
              togglingIds={togglingIds}
              onEdit={openEdit}
              onCreateFrom={openCreateFrom}
              onDelete={openDelete}
              onEmailFilter={filterByEmail}
              fallbackFocusRef={createButtonRef}
              viewVisible={!desktopLayout}
            />
          </div>
          <div className={cn('hidden lg:block', fill && TABLE_FILL_SLOT_CLASS)}>
            <AccountTable
              accounts={accounts}
              filtered={filtered}
              onClearFilters={clearFilters}
              onToggleActive={toggleActive}
              togglingIds={togglingIds}
              onEdit={openEdit}
              onCreateFrom={openCreateFrom}
              onDelete={openDelete}
              onEmailFilter={filterByEmail}
              fallbackFocusRef={createButtonRef}
              viewVisible={desktopLayout}
            />
          </div>
          {total > 0 && (
            <Pagination
              label="账号列表分页"
              page={state.page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              pageSizeOptions={ACCOUNTS_PAGE_SIZE_OPTIONS}
              onPageSizeChange={setPageSize}
              className="shrink-0"
            />
          )}
        </div>
      )}
      <AccountFormDialog
        open={formOpen}
        onOpenChange={(next) => {
          // 关闭时清掉模板，保证下次普通「新建」是空表单。
          if (!next) setFormTemplate(null)
          setFormOpen(next)
        }}
        account={formAccount}
        template={formTemplate}
        onCloseAutoFocus={restoreFocus}
      />
      <AccountDeleteDialog
        account={deleteAccount}
        open={deleteAccount !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteAccount(null)
        }}
        onCloseAutoFocus={restoreFocus}
      />
    </div>
  )
}
