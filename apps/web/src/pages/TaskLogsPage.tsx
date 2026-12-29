import { useMemo, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { parseTaskLogTodaySnapshot } from '@loom/contracts/task-logs'
import type { TaskLogDetailDto, TaskLogSummaryDto } from '@loom/contracts/task-logs'
import type { TaskLogListTimeBasis } from '@/api'
import { ListFillSkeleton } from '@/components/shared/ListFillSkeleton'
import { Pagination } from '@/components/shared/Pagination'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { useDetailDialogFocus, useDialogFocus } from '@/components/shared/use-dialog-focus'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import {
  TABLE_FILL_BODY_CLASS,
  TABLE_FILL_PAGE_CLASS,
  TABLE_FILL_SLOT_CLASS,
  tableFillsViewport,
} from '@/components/shared/list-layout'
import { listPageLoading } from '@/components/shared/use-list-query'
import { cn } from '@/lib/utils'
import { TaskLogCardList } from '@/components/task-logs/TaskLogCardList'
import { TaskLogCardListSkeleton } from '@/components/task-logs/TaskLogCardListSkeleton'
import { TaskLogDetailSheet } from '@/components/task-logs/TaskLogDetailSheet'
import { TaskLogRetentionNote } from '@/components/task-logs/TaskLogRetentionNote'
import { TASK_LOG_TABLE_COLUMNS, TaskLogTable } from '@/components/task-logs/TaskLogTable'
import { TaskLogToolbar } from '@/components/task-logs/TaskLogToolbar'
import { ManualTriggerDialog } from '@/components/task-logs/ManualTriggerDialog'
import { taskLogSummaryFromDetail } from '@/components/task-logs/manual-notification-result'
import { Button } from '@/components/ui/button'
import {
  TASK_LOGS_DEFAULT_PAGE_SIZE,
  TASK_LOGS_PAGE_SIZE_OPTIONS,
  hasActiveTaskLogFilters,
} from '@/components/task-logs/task-log-list-query'
import { useTaskLogList } from '@/components/task-logs/use-task-log-list'
import { SystemTimeZoneError } from '@/components/system-settings/SystemTimeZoneError'
import { SystemTimeZoneRefreshError } from '@/components/system-settings/SystemTimeZoneRefreshError'
import { systemTimeZoneApiErrorKind } from '@/components/system-settings/system-settings-errors'
import { effectiveTimeZoneKey } from '@/components/system-settings/time-zone-options'
import { useSystemDateSync } from '@/components/system-settings/use-system-date-sync'
import { useSystemLocalDate } from '@/components/system-settings/use-system-local-date'

/**
 * 任务日志页：只读查看自动任务（通知任务、数据清理）与手动任务（测试通知、
 * 域名到期提醒）的执行记录。默认最近 7 天、第 1 页、每页 20 条、按实际执行时间倒序；
 * 保留期 30 天，最多可查看最近 30 天。工具栏直接切换时间范围与执行结果，
 * 筛选浮层选择任务类型与来源；桌面为六列表格、窄屏为字段相同的卡片，
 * 点击后在右侧抽屉按需加载详情。系统时区是「今天」筛选与全部时间展示的唯一来源；
 * today 响应的快照是当次列表筛选与展示的唯一解释依据，缺失或非法时按列表失败处理，
 * 不回退浏览器时区。
 */
export default function TaskLogsPage() {
  const systemDate = useSystemLocalDate()
  const localDate = systemDate.status === 'ready' ? systemDate.localDate : null
  const systemTimeZone = systemDate.timeZone
  const systemBlocked =
    systemDate.status === 'error' ||
    (systemDate.status === 'ready' && (localDate === null || systemTimeZone === null))
  const systemBlockedErrorKind =
    systemDate.errorKind ?? (systemDate.status === 'ready' ? 'invalid' : 'unknown')
  const systemTimeZoneKey = systemTimeZone ? effectiveTimeZoneKey(systemTimeZone) : null
  const timeBasis = useMemo<TaskLogListTimeBasis | null>(
    () =>
      localDate !== null && systemTimeZoneKey !== null
        ? { localDate, timeZoneKey: systemTimeZoneKey }
        : null,
    [localDate, systemTimeZoneKey],
  )
  const {
    state,
    setRange,
    setType,
    setTrigger,
    setResult,
    setPage,
    setPageSize,
    resetFilters,
    query,
  } = useTaskLogList(timeBasis)

  // today 响应快照是本次筛选与展示的唯一时区/日期依据；缺失或非法按列表失败处理。
  const rawToday: unknown =
    state.range === 'today' && query.data !== undefined ? query.data.today : undefined
  const usableToday = parseTaskLogTodaySnapshot(rawToday)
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
  const listTimeZoneErrorKind = systemTimeZoneApiErrorKind(query.isError ? query.error : null)

  // 日期/时区同步：服务端快照与客户端不一致时有界重新校准；系统设置从 stale 恢复
  // 且日期未变时重取列表。列表查询键已含时区，切区时变键会自动发起新请求。
  const snapshotDate = snapshot?.localDate ?? null
  const snapshotTimeZoneKey = snapshot ? effectiveTimeZoneKey(snapshot.timeZone) : null
  useSystemDateSync({
    systemBlocked,
    localDate,
    snapshot: snapshotDate,
    snapshotTimeZoneKey,
    timeZoneKey: systemTimeZoneKey,
    systemStale: systemDate.stale,
    retrySystemDate: systemDate.retry,
    refetchList: query.refetch,
    refetchOnTimeZoneChange: false,
  })

  const logs = query.data?.logs ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? TASK_LOGS_DEFAULT_PAGE_SIZE
  const filtered = hasActiveTaskLogFilters(state)
  const loading = listPageLoading(query, logs, total)
  const fill = tableFillsViewport({
    isError: listFailed || systemBlocked,
    loading,
    total: query.data?.total,
    tableView: true,
  })

  // 当前查看详情的摘要行；null 表示关闭，传 null 后抽屉用最后一次摘要播退出动画。
  const [detailLog, setDetailLog] = useState<TaskLogSummaryDto | null>(null)
  // 手动刷新时递增，让打开中的详情也按当前编号重取一次。
  const [detailRefreshToken, setDetailRefreshToken] = useState(0)
  // 工具栏常驻筛选按钮：详情关闭后原行入口不可用时退回这里。
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null)
  // 手动刷新同步防重：点击后的同一 tick 内重复触发不会多发明细或列表请求。
  const refreshInFlightRef = useRef(false)
  const { captureOpener, closeFocusHandler, resetDetailHandoff } = useDetailDialogFocus(
    filterTriggerRef,
    { detail: detailLog !== null, form: false, delete: false },
  )

  // 手动触发弹窗与焦点：弹窗交棒给详情抽屉时不把焦点抢回触发按钮，详情关闭后仍回到手动触发。
  const [manualOpen, setManualOpen] = useState(false)
  const manualTriggerRef = useRef<HTMLButtonElement | null>(null)
  const manualHandoffRef = useRef(false)
  const { captureOpener: captureManualOpener, restoreFocus: restoreManualFocus } =
    useDialogFocus(manualTriggerRef)

  const openManualDialog = () => {
    if (manualOpen) return
    manualHandoffRef.current = false
    captureManualOpener(manualTriggerRef.current)
    setManualOpen(true)
  }

  const handleManualCloseAutoFocus = (event: Event) => {
    if (manualHandoffRef.current) {
      manualHandoffRef.current = false
      event.preventDefault()
      return
    }
    restoreManualFocus(event)
  }

  const handleManualViewDetail = (detail: TaskLogDetailDto) => {
    manualHandoffRef.current = true
    resetDetailHandoff()
    captureOpener(manualTriggerRef.current)
    setManualOpen(false)
    setDetailLog(taskLogSummaryFromDetail(detail))
  }

  const openDetail = (log: TaskLogSummaryDto, anchor?: HTMLElement | null) => {
    resetDetailHandoff()
    captureOpener(anchor)
    setDetailLog(log)
  }

  const refreshLogs = () => {
    if (timeBasis === null || systemBlocked || query.isFetching || refreshInFlightRef.current)
      return
    refreshInFlightRef.current = true
    setDetailRefreshToken((token) => token + 1)
    void Promise.resolve(query.refetch({ cancelRefetch: true })).finally(() => {
      refreshInFlightRef.current = false
    })
  }

  const refreshing = query.isFetching || timeBasis === null || systemBlocked

  return (
    <div className={cn('w-full', fill && TABLE_FILL_PAGE_CLASS)}>
      <TaskLogRetentionNote className="mb-3 shrink-0" />
      <TaskLogToolbar
        range={state.range}
        onRangeChange={setRange}
        type={state.type}
        onTypeChange={setType}
        trigger={state.trigger}
        onTriggerChange={setTrigger}
        result={state.result}
        onResultChange={setResult}
        onResetFilters={resetFilters}
        onRefresh={refreshLogs}
        refreshing={refreshing}
        filterTriggerRef={filterTriggerRef}
        actions={
          <Button
            ref={manualTriggerRef}
            type="button"
            variant="outline"
            data-dialog-opener="true"
            aria-haspopup="dialog"
            className="h-9 shrink-0 touch-manipulation gap-1.5 px-3 sm:h-8 sm:px-2.5"
            onClick={openManualDialog}
          >
            <Send aria-hidden="true" className="size-3.5" />
            <span>手动触发</span>
          </Button>
        }
      />
      <p role="status" aria-live="polite" className="sr-only">
        {query.data ? `共 ${total} 条任务日志` : ''}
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
        <SystemTimeZoneRefreshError
          refreshErrorKind={systemDate.refreshErrorKind}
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
            title="任务日志加载失败。"
            description="请检查网络后重试。"
            onRetry={listRetry.retry}
            retrying={listRetry.retrying}
          />
        )
      ) : loading ? (
        <ListFillSkeleton
          columns={TASK_LOG_TABLE_COLUMNS}
          cardSkeleton={<TaskLogCardListSkeleton />}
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
            <TaskLogCardList
              logs={logs}
              timeZone={displayTimeZone}
              filtered={filtered}
              onClearFilters={resetFilters}
              onView={openDetail}
              activeId={detailLog?.id ?? null}
            />
          </div>
          <div className={cn('hidden lg:block', fill && TABLE_FILL_SLOT_CLASS)}>
            <TaskLogTable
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
              label="任务日志分页"
              page={state.page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              pageSizeOptions={TASK_LOGS_PAGE_SIZE_OPTIONS}
              onPageSizeChange={setPageSize}
              className="shrink-0"
            />
          )}
        </div>
      )}
      <ManualTriggerDialog
        open={manualOpen}
        onOpenChange={setManualOpen}
        systemTimeZone={systemTimeZone}
        onViewDetail={handleManualViewDetail}
        onCloseAutoFocus={handleManualCloseAutoFocus}
      />
      <TaskLogDetailSheet
        log={detailLog}
        timeZone={displayTimeZone}
        refreshToken={detailRefreshToken}
        refreshing={refreshing}
        onRefresh={refreshLogs}
        onOpenChange={(next) => {
          if (!next) setDetailLog(null)
        }}
        onCloseAutoFocus={closeFocusHandler('detail')}
      />
    </div>
  )
}
