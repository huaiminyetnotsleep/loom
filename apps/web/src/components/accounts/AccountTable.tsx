import type { RefObject } from 'react'
import { Pencil } from 'lucide-react'
import type { AccountRow } from '@/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { TableChips, TABLE_CHIP_VISIBLE_CLASS } from '@/components/shared/TableChips'
import { SkeletonText, type TableColumnDef } from '@/components/shared/TableSkeleton'
import {
  TABLE_EMPTY_VALUE_CLASS,
  TABLE_ROW_ACTION_CLASS,
  TABLE_ROW_REVEAL_CLASS,
  TABLE_STICKY_HEAD_CLASS,
  tableStickyActionsCellClass,
  tableStickyActionsHeadClass,
  tableStickyActionsScrollPaddingClass,
} from '@/components/shared/list-layout'
import { AccountEmptyState } from './AccountEmptyState'
import { AccountActiveSwitch } from './AccountActiveSwitch'
import { AccountCopyButton } from './AccountCopyButton'
import { AccountEmailFilterButton } from './AccountEmailFilterButton'
import { AccountRowMenu } from './AccountRowMenu'
import { accountDisplayLabel, accountRowLabel } from './account-label'

/**
 * 账号表格的列定义：真实表头、表体单元格和加载骨架共用这一份列顺序与宽度类。
 * 标签与备注收敛进右侧详情抽屉，主表精简为 6 列。
 */
export const ACCOUNT_TABLE_COLUMNS: readonly TableColumnDef[] = [
  {
    key: 'identifier',
    label: '账号',
    cellClassName: 'min-w-44 whitespace-normal',
    placeholder: (
      <div className="flex min-w-0 flex-col">
        <SkeletonText className="w-fit max-w-44 truncate font-medium">用户-账号</SkeletonText>
        <div className="flex items-center gap-0.5">
          <SkeletonText className="min-w-0 w-fit max-w-44 truncate font-mono text-xs text-muted-foreground">
            user-account
          </SkeletonText>
          <Skeleton className="size-6 shrink-0" />
        </div>
      </div>
    ),
  },
  {
    key: 'email',
    label: '绑定邮箱',
    headClassName: 'min-w-32',
    cellClassName: 'min-w-32 max-w-56 whitespace-nowrap',
    placeholder: (
      <div className="flex items-center gap-0.5">
        <span className="-mx-1 inline-flex max-w-44 items-center justify-start gap-0 rounded-lg border border-transparent px-1 py-0.5 font-mono text-sm font-normal">
          <SkeletonText className="min-w-0 truncate">user@example.com</SkeletonText>
        </span>
        <Skeleton className="size-6 shrink-0" />
      </div>
    ),
  },
  {
    key: 'sites',
    label: '站点',
    headClassName: 'min-w-28 whitespace-nowrap',
    cellClassName: 'min-w-28 max-w-56 whitespace-nowrap',
    placeholder: (
      <div className="flex min-w-0 flex-nowrap items-center gap-1">
        <SkeletonText className={TABLE_CHIP_VISIBLE_CLASS} barClassName="rounded-md">
          域名-注册商
        </SkeletonText>
        <SkeletonText className={TABLE_CHIP_VISIBLE_CLASS} barClassName="rounded-md">
          域名-DNS
        </SkeletonText>
      </div>
    ),
  },
  {
    key: 'passwordLocation',
    label: '密码库位置',
    headClassName: 'min-w-28 whitespace-nowrap',
    cellClassName: 'min-w-28 max-w-64 whitespace-nowrap',
    placeholder: (
      <SkeletonText className="block w-fit max-w-64 truncate text-sm">密码库位置</SkeletonText>
    ),
  },
  {
    key: 'status',
    label: '状态',
    headClassName: 'whitespace-nowrap',
    cellClassName: 'whitespace-nowrap',
    placeholder: <Skeleton className="h-[18.4px] w-8 shrink-0 rounded-full" />,
  },
  {
    key: 'actions',
    label: '操作',
    headClassName: `${tableStickyActionsHeadClass('twoActions')} text-right whitespace-nowrap`,
    cellClassName: tableStickyActionsCellClass('twoActions'),
    placeholder: (
      <div className="flex justify-end gap-1">
        <Skeleton className="size-7" />
        <Skeleton className="size-7" />
      </div>
    ),
  },
]

const [
  identifierColumn,
  emailColumn,
  sitesColumn,
  passwordLocationColumn,
  statusColumn,
  actionsColumn,
] = ACCOUNT_TABLE_COLUMNS

export interface AccountTableProps {
  accounts: AccountRow[]
  filtered?: boolean
  onClearFilters?: () => void
  onCreate?: () => void
  onToggleActive: (account: AccountRow) => void
  togglingIds: ReadonlySet<number>
  onEdit: (account: AccountRow) => void
  onCreateFrom: (account: AccountRow) => void
  onDelete: (account: AccountRow) => void
  onEmailFilter: (email: string) => void
  /** 点击行主体打开右侧详情抽屉；提供时整行呈现可点击手型，账号名称另为可聚焦详情按钮。 */
  onView?: (account: AccountRow, anchor?: HTMLElement | null) => void
  /** 当前正在详情抽屉中查看的账号 id；用于柔和突出对应行。 */
  activeId?: number | null
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
  viewVisible?: boolean
}

function AccountTableRow({
  account,
  togglingIds,
  onToggleActive,
  onEdit,
  onCreateFrom,
  onDelete,
  onEmailFilter,
  onView,
  active,
  viewVisible,
  fallbackFocusRef,
}: {
  account: AccountRow
  togglingIds: ReadonlySet<number>
  onToggleActive: (account: AccountRow) => void
  onEdit: (account: AccountRow) => void
  onCreateFrom: (account: AccountRow) => void
  onDelete: (account: AccountRow) => void
  onEmailFilter: (email: string) => void
  onView?: (account: AccountRow, anchor?: HTMLElement | null) => void
  active?: boolean
  viewVisible: boolean
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
}) {
  const displayName = accountDisplayLabel(account)
  const rowLabel = accountRowLabel(account)
  const toggling = togglingIds.has(account.id)

  return (
    <TableRow
      data-account-row={account.id}
      data-active={active || undefined}
      className={cn('group/row', onView && 'cursor-pointer', active && 'bg-accent/55')}
      onClick={(event) => onView?.(account, event.currentTarget)}
    >
      <TableCell className={identifierColumn.cellClassName}>
        <div className="flex min-w-0 flex-col">
          {displayName &&
            (onView ? (
              <button
                type="button"
                data-dialog-opener=""
                aria-label={`查看 ${rowLabel} 详情`}
                title={displayName}
                className="max-w-44 cursor-pointer truncate rounded-sm text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={(event) => {
                  event.stopPropagation()
                  onView(account, event.currentTarget)
                }}
              >
                {displayName}
              </button>
            ) : (
              <span className="max-w-44 truncate font-medium" title={displayName}>
                {displayName}
              </span>
            ))}
          <div className="flex items-center gap-0.5">
            {displayName ? (
              <span
                className="min-w-0 max-w-44 truncate font-mono text-xs text-muted-foreground"
                title={account.identifier}
              >
                {account.identifier}
              </span>
            ) : onView ? (
              <button
                type="button"
                data-dialog-opener=""
                aria-label={`查看 ${rowLabel} 详情`}
                className="min-w-0 cursor-pointer rounded-sm font-mono break-all text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={(event) => {
                  event.stopPropagation()
                  onView(account, event.currentTarget)
                }}
              >
                {account.identifier}
              </button>
            ) : (
              <span className="min-w-0 font-mono break-all">{account.identifier}</span>
            )}
            <AccountCopyButton
              value={account.identifier}
              field="identifier"
              label={`复制 ${rowLabel} 的登录账号`}
              className={TABLE_ROW_REVEAL_CLASS}
            />
          </div>
        </div>
      </TableCell>
      <TableCell className={emailColumn.cellClassName}>
        {account.email ? (
          <div className="flex items-center gap-0.5" onClick={(event) => event.stopPropagation()}>
            <AccountEmailFilterButton
              email={account.email}
              className="max-w-44 text-sm"
              onEmailFilter={onEmailFilter}
            />
            <AccountCopyButton
              value={account.email}
              field="email"
              label={`复制 ${rowLabel} 的绑定邮箱`}
              className={TABLE_ROW_REVEAL_CLASS}
            />
          </div>
        ) : (
          <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
        )}
      </TableCell>
      <TableCell className={sitesColumn.cellClassName}>
        {account.sites.length > 0 ? (
          <TableChips
            items={account.sites.map((site) => ({ key: site.id, label: site.name }))}
            ariaLabel={`${rowLabel} 的站点`}
            overflowLabel={(count) => `${rowLabel} 还有 ${count} 个站点`}
          />
        ) : (
          <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
        )}
      </TableCell>
      <TableCell className={passwordLocationColumn.cellClassName}>
        {account.password_location ? (
          <span
            className="block max-w-64 truncate text-sm text-foreground/85"
            title={account.password_location}
          >
            {account.password_location}
          </span>
        ) : (
          <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
        )}
      </TableCell>
      <TableCell
        className={statusColumn.cellClassName}
        onClick={(event) => event.stopPropagation()}
      >
        <AccountActiveSwitch
          account={account}
          toggling={togglingIds.has(account.id)}
          onToggle={onToggleActive}
          label={`切换 ${rowLabel} 的启用状态`}
        />
      </TableCell>
      <TableCell
        className={actionsColumn.cellClassName}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex justify-end gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={cn(TABLE_ROW_ACTION_CLASS, toggling && 'opacity-50')}
                aria-disabled={toggling || undefined}
                aria-label={`编辑 ${rowLabel}`}
                onClick={() => {
                  if (!toggling) onEdit(account)
                }}
              >
                <Pencil aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>
              编辑
            </TooltipContent>
          </Tooltip>
          <AccountRowMenu
            account={account}
            rowLabel={rowLabel}
            onCreateFrom={onCreateFrom}
            onDelete={onDelete}
            triggerClassName={TABLE_ROW_ACTION_CLASS}
            viewVisible={viewVisible}
            fallbackFocusRef={fallbackFocusRef}
          />
        </div>
      </TableCell>
    </TableRow>
  )
}

/** 账号表格（桌面列表）：精简展示 6 列，点击行打开详情抽屉查看完整标签与备注。 */
export function AccountTable({
  accounts,
  filtered = false,
  onClearFilters,
  onCreate,
  onToggleActive,
  togglingIds,
  onEdit,
  onCreateFrom,
  onDelete,
  onEmailFilter,
  onView,
  activeId = null,
  fallbackFocusRef,
  viewVisible = true,
}: AccountTableProps) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-lg border lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-auto [&_[data-slot=table-container]]:overflow-visible',
        tableStickyActionsScrollPaddingClass('twoActions'),
      )}
    >
      <TooltipProvider delayDuration={150}>
        <Table>
          <TableHeader className="[&_tr]:border-b-0">
            <TableRow>
              {ACCOUNT_TABLE_COLUMNS.map((column) => (
                <TableHead
                  key={column.key}
                  className={cn(TABLE_STICKY_HEAD_CLASS, column.headClassName)}
                >
                  {column.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.length === 0 ? (
              <TableRow>
                <TableCell colSpan={ACCOUNT_TABLE_COLUMNS.length} className="whitespace-normal">
                  <AccountEmptyState
                    filtered={filtered}
                    onClearFilters={onClearFilters}
                    onCreate={onCreate}
                    className="min-h-36 py-6"
                  />
                </TableCell>
              </TableRow>
            ) : (
              accounts.map((account) => (
                <AccountTableRow
                  key={account.id}
                  account={account}
                  togglingIds={togglingIds}
                  onToggleActive={onToggleActive}
                  onEdit={onEdit}
                  onCreateFrom={onCreateFrom}
                  onDelete={onDelete}
                  onEmailFilter={onEmailFilter}
                  onView={onView}
                  active={activeId === account.id}
                  viewVisible={viewVisible}
                  fallbackFocusRef={fallbackFocusRef}
                />
              ))
            )}
          </TableBody>
        </Table>
      </TooltipProvider>
    </div>
  )
}
