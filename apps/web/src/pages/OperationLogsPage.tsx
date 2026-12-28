import { useEffect, useMemo, useRef, useState } from 'react'
import {
  parseOperationLogTodaySnapshot,
  type OperationLogSummaryDto,
} from '@loom/contracts/operation-logs'
import type { OperationLogListTimeBasis } from '@/api'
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
import { operationLogTimeZoneErrorKind } from '@/components/operation-logs/operation-log-query'
import { useOperationLogList } from '@/components/operation-logs/use-operation-log-list'
import { describeSystemSettingsRefreshError } from '@/components/system-settings/system-settings-errors'
import { SystemTimeZoneError } from '@/components/system-settings/SystemTimeZoneError'
import { createSystemDateSync } from '@/components/system-settings/system-date-sync'
import { effectiveTimeZoneKey } from '@/components/system-settings/time-zone-options'
import { useSystemLocalDate } from '@/components/system-settings/use-system-local-date'

/**
 * 操作日志页：只读查看系统、域名、站点、账号的操作历史。
 * 默认最近 7 天、第 1 页、每页 20 条、按操作时间倒序；保留期 30 天。
 * 工具栏直接切换时间范围与结果，筛选浮层选择模块与操作类型，
 * 列表在桌面为六列表格、窄屏为字段相同的卡片，点击后在右侧抽屉按需加载详情。
 * 系统时区是「今天」筛选与全部时间展示的唯一来源；today 响应的快照是当次
 * 列表筛选与展示的唯一解释依据，缺失或非法时按列表失败处理，不回退浏览器时区。
 */
export default function OperationLogsPage() {
  const systemDate = useSystemLocalDate()
  const localDate = systemDate.status === 'ready' ? systemDate.localDate : null
  const systemTimeZone = systemDate.timeZone
  const systemBlocked =
    systemDate.status === 'error' ||
    (systemDate.status === 'ready' && (localDate === null || systemTimeZone === null))
  const systemBlockedErrorKind =
    systemDate.errorKind ?? (systemDate.status === 'ready' ? 'invalid' : 'unknown')
  const systemTimeZoneKey = systemTimeZone ? effectiveTimeZoneKey(systemTimeZone) : null
  const timeBasis = useMemo<OperationLogListTimeBasis | null>(
    () =>
      localDate !== null && systemTimeZoneKey !== null
        ? { localDate, timeZoneKey: systemTimeZoneKey }
        : null,
    [localDate, systemTimeZoneKey],
  )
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
  } = useOperationLogList(timeBasis)

  // today 响应快照是本次筛选与展示的唯一时区/日期依据；缺失或非法按列表失败处理。
  const rawToday: unknown =
    state.range === 'today' && query.data !== undefined ? query.data.today : undefined
  const usableToday = parseOperationLogTodaySnapshot(rawToday)
  const listInvalidResponse =
    !systemBlocked &&
    timeBasis !== null &&
    state.range === 'today' &&
    query.data !== undefined &&
    usableToday === null
  const snapshot = systemBlocked || timeBasis === null || query.isError ? null : usableToday
  // 列表与详情共用同一展示时区：today 使用响应快照，滚动范围使用系统生效时区；
  // 未就绪/阻断时保持 null，不隐式使用浏览器时区。
  const displayTimeZone =
    systemBlocked || systemTimeZone === null || timeBasis === null
      ? null
      : snapshot !== null
        ? snapshot.timeZone
        : systemTimeZone
  // 重试作用域跟随真实查询键（条件 + 客户端日期 + 生效时区）；旧作用域的
  // 在途重试不会拦截新作用域，迟到完成也不会清掉新状态。
  const listRetryScope = useMemo(
    () => ({
      state,
      localDate: timeBasis?.localDate ?? null,
      timeZoneKey: timeBasis?.timeZoneKey ?? null,
    }),
    [state, timeBasis],
  )
  const listRetry = useQueryRetry(query, listRetryScope)
  const listFailed = listRetry.showError || listInvalidResponse
  // 只有明确的时区 ApiError.code 才进入系统时区错误态；其余 500 保持通用列表失败。
  const listTimeZoneErrorKind = operationLogTimeZoneErrorKind(query.isError ? query.error : null)

  // 日期/时区同步：服务端快照与客户端不一致时有界重新校准；系统设置从 stale 恢复
  // 且日期未变时重取列表。列表查询键已含时区，切区时变键会自动发起新请求。
  const dateSyncRef = useRef<ReturnType<typeof createSystemDateSync> | null>(null)
  if (dateSyncRef.current === null)
    dateSyncRef.current = createSystemDateSync({ refetchOnTimeZoneChange: false })
  const snapshotDate = snapshot?.localDate ?? null
  const snapshotTimeZoneKey = snapshot ? effectiveTimeZoneKey(snapshot.timeZone) : null
  useEffect(() => {
    dateSyncRef.current?.sync(
      {
        systemBlocked,
        localDate,
        snapshot: snapshotDate,
        snapshotTimeZoneKey,
        timeZoneKey: systemTimeZoneKey,
        systemStale: systemDate.stale,
      },
      {
        retrySystemDate: systemDate.retry,
        refetchList: () => {
          void query.refetch({ cancelRefetch: false })
        },
      },
    )
  }, [
    systemBlocked,
    localDate,
    snapshotDate,
    snapshotTimeZoneKey,
    systemTimeZoneKey,
    systemDate.stale,
    systemDate.retry,
    query.refetch,
  ])

  const logs = query.data?.logs ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? OPERATION_LOGS_DEFAULT_PAGE_SIZE
  const filtered = hasActiveOperationLogFilters(state)
  const loading = listPageLoading(query, logs, total)
  const fill = tableFillsViewport({
    isError: listFailed || systemBlocked,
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
      {!systemBlocked && !listFailed && state.range === 'today' && snapshot !== null && (
        <p className="mb-3 shrink-0 text-xs text-muted-foreground">
          今天按系统日期{' '}
          <time dateTime={snapshot.localDate} className="tabular-nums">
            {snapshot.localDate}
          </time>{' '}
          计算
        </p>
      )}
      {!systemBlocked && systemDate.stale && systemDate.refreshErrorKind !== null && (
        <QueryErrorState
          variant="compact"
          title="未能刷新系统时区。"
          description={describeSystemSettingsRefreshError(systemDate.refreshErrorKind)}
          onRetry={systemDate.retry}
          retrying={systemDate.retrying}
          className="mb-4 shrink-0"
        />
      )}
      {systemBlocked ? (
        <SystemTimeZoneError
          errorKind={systemBlockedErrorKind}
          onRetry={systemDate.retry}
          retrying={systemDate.retrying}
        />
      ) : listFailed ? (
        listTimeZoneErrorKind !== null ? (
          <SystemTimeZoneError
            errorKind={listTimeZoneErrorKind}
            onRetry={listRetry.retry}
            retrying={listRetry.retrying}
          />
        ) : (
          <QueryErrorState
            title="操作记录加载失败。"
            description="请检查网络后重试。"
            onRetry={listRetry.retry}
            retrying={listRetry.retrying}
          />
        )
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
              timeZone={displayTimeZone}
              filtered={filtered}
              onClearFilters={resetFilters}
              onView={openDetail}
              activeId={detailLog?.id ?? null}
            />
          </div>
          <div className={cn('hidden lg:block', fill && TABLE_FILL_SLOT_CLASS)}>
            <OperationLogTable
              logs={logs}
              timeZone={displayTimeZone}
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
        timeZone={displayTimeZone}
        onOpenChange={(next) => {
          if (!next) setDetailLog(null)
        }}
        onCloseAutoFocus={closeFocusHandler('detail')}
      />
    </div>
  )
}
