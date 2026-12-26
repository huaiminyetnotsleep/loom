import { useRef, useState } from 'react'
import type { OperationLogSummaryDto } from '@loom/contracts/operation-logs'
import { ListFillSkeleton } from '@/components/shared/ListFillSkeleton'
import { Pagination } from '@/components/shared/Pagination'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { useDetailDialogFocus } from '@/components/shared/use-dialog-focus'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import {
  TABLE_FILL_BODY_CLASS,
  TABLE_FILL_PAGE_CLASS,
  TABLE_FILL_SLOT_CLASS,
  tableFillsViewport,
} from '@/components/shared/list-layout'
import { listPageLoading } from '@/components/shared/use-list-query'
import { cn } from '@/lib/utils'
import { OperationLogCardList } from '@/components/operation-logs/OperationLogCardList'
import { OperationLogCardListSkeleton } from '@/components/operation-logs/OperationLogCardListSkeleton'
import { OperationLogDetailSheet } from '@/components/operation-logs/OperationLogDetailSheet'
import { OperationLogRetentionNote } from '@/components/operation-logs/OperationLogRetentionNote'
import {
  OPERATION_LOG_TABLE_COLUMNS,
  OperationLogTable,
} from '@/components/operation-logs/OperationLogTable'
import { OperationLogToolbar } from '@/components/operation-logs/OperationLogToolbar'
import {
  OPERATION_LOGS_DEFAULT_PAGE_SIZE,
  OPERATION_LOGS_PAGE_SIZE_OPTIONS,
  hasActiveOperationLogFilters,
} from '@/components/operation-logs/operation-log-list-query'
import { useOperationLogList } from '@/components/operation-logs/use-operation-log-list'

/**
 * 操作日志页：只读查看系统、域名、站点、账号的操作历史。
 * 默认最近 7 天、第 1 页、每页 20 条、按操作时间倒序；保留期 30 天。
 * 工具栏直接切换时间范围与结果，筛选浮层选择模块与操作类型，
 * 列表在桌面为六列表格、窄屏为字段相同的卡片，点击后在右侧抽屉按需加载详情。
 */
export default function OperationLogsPage() {
  const {
    state,
    searchInput,
    setSearchInput,
    setSearchComposing,
    setRange,
    setResult,
    setModule,
    setAction,
    setPage,
    setPageSize,
    resetFilters,
    query,
  } = useOperationLogList()
  // 查询范围即当前条件对象：旧范围的重试收尾不会影响新条件的状态。
  const listRetry = useQueryRetry(query, state)
  const listFailed = listRetry.showError

  const logs = query.data?.logs ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? OPERATION_LOGS_DEFAULT_PAGE_SIZE
  const filtered = hasActiveOperationLogFilters(state)
  const loading = listPageLoading(query, logs, total)
  const fill = tableFillsViewport({
    isError: listFailed,
    loading,
    total: query.data?.total,
    tableView: true,
  })

  // 当前查看详情的摘要行；null 表示关闭，传 null 后抽屉用最后一次摘要播退出动画。
  const [detailLog, setDetailLog] = useState<OperationLogSummaryDto | null>(null)
  // 工具栏常驻筛选按钮：详情关闭后原行入口不可用时退回这里。
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null)
  const { captureOpener, closeFocusHandler, resetDetailHandoff } = useDetailDialogFocus(
    filterTriggerRef,
    { detail: detailLog !== null, form: false, delete: false },
  )

  const openDetail = (log: OperationLogSummaryDto, anchor?: HTMLElement | null) => {
    resetDetailHandoff()
    captureOpener(anchor)
    setDetailLog(log)
  }

  return (
    <div className={cn('w-full', fill && TABLE_FILL_PAGE_CLASS)}>
      <OperationLogRetentionNote className="mb-3 shrink-0" />
      <OperationLogToolbar
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        onSearchCompositionChange={setSearchComposing}
        range={state.range}
        onRangeChange={setRange}
        result={state.result}
        onResultChange={setResult}
        module={state.module}
        onModuleChange={setModule}
        action={state.action}
        onActionChange={setAction}
        onResetFilters={resetFilters}
        filterTriggerRef={filterTriggerRef}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {query.data ? `共 ${total} 条操作记录` : ''}
      </p>
      {listFailed ? (
        <QueryErrorState
          title="操作记录加载失败。"
          description="请检查网络后重试。"
          onRetry={listRetry.retry}
          retrying={listRetry.retrying}
        />
      ) : loading ? (
        <ListFillSkeleton
          columns={OPERATION_LOG_TABLE_COLUMNS}
          cardSkeleton={<OperationLogCardListSkeleton />}
        />
      ) : (
        <div
          className={cn(
            'animate-in fade-in-0 duration-200 transition-opacity',
            query.isFetching && 'opacity-65',
            fill && TABLE_FILL_BODY_CLASS,
          )}
        >
          {/* 窄于 lg 用卡片列表，lg 及以上用表格；两套视图共用同一组查询条件与详情回调。 */}
          <div className="lg:hidden">
            <OperationLogCardList
              logs={logs}
              filtered={filtered}
              onClearFilters={resetFilters}
              onView={openDetail}
              activeId={detailLog?.id ?? null}
            />
          </div>
          <div className={cn('hidden lg:block', fill && TABLE_FILL_SLOT_CLASS)}>
            <OperationLogTable
              logs={logs}
              filtered={filtered}
              onClearFilters={resetFilters}
              onView={openDetail}
              activeId={detailLog?.id ?? null}
            />
          </div>
          {total > 0 && (
            <Pagination
              label="操作记录分页"
              page={state.page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              pageSizeOptions={OPERATION_LOGS_PAGE_SIZE_OPTIONS}
              onPageSizeChange={setPageSize}
              className="shrink-0"
            />
          )}
        </div>
      )}
      <OperationLogDetailSheet
        log={detailLog}
        onOpenChange={(next) => {
          if (!next) setDetailLog(null)
        }}
        onCloseAutoFocus={closeFocusHandler('detail')}
      />
    </div>
  )
}
