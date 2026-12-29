import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskLogDetailDto, TaskLogSummaryDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { ApiError } from '@/api/client'
import type { TaskLogListTimeBasis } from '@/api'
import { TABLE_FILL_BODY_CLASS, TABLE_FILL_PAGE_CLASS } from '@/components/shared/list-layout'
import type { TaskLogListState } from '@/components/task-logs/task-log-list-query'
import {
  makeTaskLogDetail,
  makeTaskLogSummary,
  makeTaskLogSummaryFields,
} from '@/components/task-logs/__tests__/fixtures'
import TaskLogsPage from '../TaskLogsPage'
import { paths } from '@/routes/paths'

interface CapturedQuery {
  data:
    | {
        logs: TaskLogSummaryDto[]
        total: number
        page: number
        pageSize: number
        today?: unknown
      }
    | undefined
  error?: unknown
  isError: boolean
  isPending: boolean
  isFetching: boolean
  isSuccess: boolean
  refetch: ReturnType<typeof vi.fn>
}

interface CapturedSystemDate {
  status: 'loading' | 'ready' | 'error'
  timeZone: EffectiveTimeZone | null
  localDate: string | null
  errorKind?: string | null
  stale?: boolean
  refreshErrorKind?: 'network' | 'timeout' | 'unavailable' | null
  updatedAt?: number | null
  retrying?: boolean
  showError?: boolean
  retry: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted(() => ({
  listState: {
    range: '7d',
    type: null,
    trigger: null,
    result: 'all',
    page: 1,
    pageSize: 20,
  } as TaskLogListState,
  listHandlers: {
    setRange: vi.fn(),
    setType: vi.fn(),
    setTrigger: vi.fn(),
    setResult: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    resetFilters: vi.fn(),
  },
  query: undefined as unknown as CapturedQuery,
  retryController: {
    showError: false,
    retrying: false,
    retry: vi.fn(),
  },
  retryCalls: [] as { query: unknown; scope: unknown }[],
  listTimeBases: [] as (TaskLogListTimeBasis | null)[],
  systemDate: undefined as unknown as CapturedSystemDate,
  dateSyncCalls: [] as {
    systemBlocked: boolean
    localDate: string | null
    snapshot: string | null
    snapshotTimeZoneKey?: string | null
    timeZoneKey: string | null
    systemStale: boolean
    retrySystemDate: () => void
    refetchList: unknown
    refetchOnTimeZoneChange?: boolean
  }[],
  errorProps: undefined as
    | {
        title: string
        description?: string
        onRetry?: () => void
        retrying?: boolean
        variant?: string
        className?: string
      }
    | undefined,
  toolbarProps: undefined as Record<string, unknown> | undefined,
  tableProps: undefined as
    | {
        logs: TaskLogSummaryDto[]
        timeZone?: EffectiveTimeZone | null
        filtered?: boolean
        onClearFilters?: () => void
        onView?: (log: TaskLogSummaryDto, anchor?: HTMLElement | null) => void
        activeId?: number | null
      }
    | undefined,
  cardProps: undefined as
    | {
        logs: TaskLogSummaryDto[]
        timeZone?: EffectiveTimeZone | null
        filtered?: boolean
        onClearFilters?: () => void
        onView?: (log: TaskLogSummaryDto, anchor?: HTMLElement | null) => void
        activeId?: number | null
      }
    | undefined,
  detailProps: undefined as
    | {
        log: TaskLogSummaryDto | null
        timeZone?: EffectiveTimeZone | null
        refreshToken?: number
        refreshing?: boolean
        onRefresh: () => void
        onOpenChange: (open: boolean) => void
        onCloseAutoFocus?: (event: Event) => void
      }
    | undefined,
  paginationProps: undefined as
    | {
        label: string
        page: number
        pageSize: number
        total: number
        pageSizeOptions?: readonly number[]
        onPageChange: (page: number) => void
        onPageSizeChange?: (pageSize: number) => void
      }
    | undefined,
  focusCalls: [] as { fallbackRef: unknown; options: unknown }[],
  focus: {
    captureOpener: vi.fn(),
    resetDetailHandoff: vi.fn(),
    closeFocusHandler: vi.fn(),
    closeHandler: vi.fn(),
  },
  manualFocusCalls: [] as unknown[],
  manualFocus: {
    captureOpener: vi.fn(),
    restoreFocus: vi.fn(),
  },
  manualDialogProps: undefined as
    | {
        open: boolean
        onOpenChange: (open: boolean) => void
        systemTimeZone?: EffectiveTimeZone | null
        onViewDetail: (detail: TaskLogDetailDto) => void
        onCloseAutoFocus?: (event: Event) => void
      }
    | undefined,
  states: [] as unknown[],
  refs: [] as { current: unknown }[],
  stateIndex: 0,
  refIndex: 0,
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: ((initial: unknown) => {
      const index = mocks.stateIndex++
      if (index >= mocks.states.length) {
        mocks.states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      }
      const setState = (next: unknown) => {
        mocks.states[index] =
          typeof next === 'function'
            ? (next as (previous: unknown) => unknown)(mocks.states[index])
            : next
      }
      return [mocks.states[index], setState]
    }) as typeof actual.useState,
    useRef: ((initial: unknown) => {
      const index = mocks.refIndex++
      if (index >= mocks.refs.length) mocks.refs[index] = { current: initial }
      return mocks.refs[index]
    }) as typeof actual.useRef,
  }
})

vi.mock('@/components/task-logs/use-task-log-list', () => ({
  useTaskLogList: (timeBasis: TaskLogListTimeBasis | null) => {
    mocks.listTimeBases.push(timeBasis)
    return {
      state: mocks.listState,
      ...mocks.listHandlers,
      query: mocks.query,
    }
  },
}))

vi.mock('@/components/system-settings/use-system-local-date', () => ({
  useSystemLocalDate: () => mocks.systemDate,
}))

vi.mock('@/components/system-settings/use-system-date-sync', () => ({
  useSystemDateSync: (options: (typeof mocks.dateSyncCalls)[number]) => {
    mocks.dateSyncCalls.push(options)
  },
}))

vi.mock('@/components/shared/use-query-retry', () => ({
  useQueryRetry: (query: unknown, scope: unknown) => {
    mocks.retryCalls.push({ query, scope })
    return mocks.retryController
  },
}))

vi.mock('@/components/shared/use-dialog-focus', () => ({
  useDetailDialogFocus: (fallbackRef: unknown, options: unknown) => {
    mocks.focusCalls.push({ fallbackRef, options })
    return {
      captureOpener: mocks.focus.captureOpener,
      resetDetailHandoff: mocks.focus.resetDetailHandoff,
      closeFocusHandler: mocks.focus.closeFocusHandler,
    }
  },
  useDialogFocus: (fallbackRef: unknown) => {
    mocks.manualFocusCalls.push(fallbackRef)
    return {
      captureOpener: mocks.manualFocus.captureOpener,
      restoreFocus: mocks.manualFocus.restoreFocus,
    }
  },
}))

vi.mock('@/components/task-logs/ManualTriggerDialog', () => ({
  ManualTriggerDialog: (props: NonNullable<typeof mocks.manualDialogProps>) => {
    mocks.manualDialogProps = props
    return null
  },
}))

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: {
    title: string
    description?: string
    onRetry?: () => void
    retrying?: boolean
    variant?: string
    className?: string
  }) => {
    mocks.errorProps = props
    return (
      <div data-stub="query-error-state" data-variant={props.variant ?? 'block'}>
        <span role="alert">{props.title}</span>
        <span>{props.description}</span>
        <button type="button" onClick={props.onRetry}>
          重试
        </button>
      </div>
    )
  },
}))

vi.mock('@/components/task-logs/TaskLogToolbar', () => ({
  TaskLogToolbar: (props: Record<string, unknown>) => {
    mocks.toolbarProps = props
    return <div data-stub="task-log-toolbar">TOOLBAR</div>
  },
}))

vi.mock('@/components/task-logs/TaskLogTable', () => ({
  TASK_LOG_TABLE_COLUMNS: [],
  TaskLogTable: (props: NonNullable<typeof mocks.tableProps>) => {
    mocks.tableProps = props
    return (
      <div data-stub="task-log-table">{props.logs.map((log) => `table-${log.id}`).join(',')}</div>
    )
  },
}))

vi.mock('@/components/task-logs/TaskLogCardList', () => ({
  TaskLogCardList: (props: NonNullable<typeof mocks.cardProps>) => {
    mocks.cardProps = props
    return (
      <div data-stub="task-log-card-list">
        {props.logs.map((log) => `card-${log.id}`).join(',')}
      </div>
    )
  },
}))

vi.mock('@/components/task-logs/TaskLogDetailSheet', () => ({
  TaskLogDetailSheet: (props: NonNullable<typeof mocks.detailProps>) => {
    mocks.detailProps = props
    return null
  },
}))

vi.mock('@/components/shared/Pagination', () => ({
  Pagination: (props: NonNullable<typeof mocks.paginationProps>) => {
    mocks.paginationProps = props
    return (
      <nav aria-label={props.label} data-stub="pagination">
        第 {props.page} / {Math.max(1, Math.ceil(props.total / props.pageSize))} 页
      </nav>
    )
  },
}))

const log = makeTaskLogSummary()
const olderLog = makeTaskLogSummary({ id: 100, task_type: 'cleanup', trigger_source: 'startup' })

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }
const NEW_YORK: EffectiveTimeZone = { kind: 'iana', name: 'America/New_York' }

function setReady(logs = [log], total = 60, page = 2, pageSize = 20, today?: unknown) {
  mocks.query.data = { logs, total, page, pageSize, ...(today === undefined ? {} : { today }) }
  mocks.query.isPending = false
  mocks.query.isError = false
  mocks.query.isSuccess = true
  mocks.query.isFetching = false
}

function setSystemDate(overrides: Partial<CapturedSystemDate> = {}) {
  mocks.systemDate = {
    status: 'ready',
    timeZone: SHANGHAI,
    localDate: '2026-12-25',
    errorKind: null,
    stale: false,
    refreshErrorKind: null,
    updatedAt: 1,
    retrying: false,
    showError: false,
    retry: vi.fn(),
    ...overrides,
  }
}

function renderPage() {
  mocks.stateIndex = 0
  mocks.refIndex = 0
  return renderToStaticMarkup(<TaskLogsPage />)
}

beforeEach(() => {
  mocks.listState = {
    range: '7d',
    type: null,
    trigger: null,
    result: 'all',
    page: 1,
    pageSize: 20,
  }
  for (const handler of Object.values(mocks.listHandlers)) handler.mockClear()
  mocks.query = {
    data: undefined,
    isError: false,
    isPending: true,
    isFetching: false,
    isSuccess: false,
    refetch: vi.fn(),
  }
  mocks.retryController = { showError: false, retrying: false, retry: vi.fn() }
  mocks.retryCalls = []
  mocks.listTimeBases = []
  mocks.dateSyncCalls = []
  mocks.errorProps = undefined
  setSystemDate()
  mocks.toolbarProps = undefined
  mocks.tableProps = undefined
  mocks.cardProps = undefined
  mocks.detailProps = undefined
  mocks.paginationProps = undefined
  mocks.focusCalls = []
  for (const fn of Object.values(mocks.focus)) fn.mockClear()
  mocks.focus.closeFocusHandler.mockImplementation(() => mocks.focus.closeHandler)
  mocks.manualFocusCalls = []
  for (const fn of Object.values(mocks.manualFocus)) fn.mockClear()
  mocks.manualDialogProps = undefined
  mocks.states = []
  mocks.refs = []
  mocks.stateIndex = 0
  mocks.refIndex = 0
})

describe('TaskLogsPage toolbar and layout', () => {
  it('shows the retention note above the toolbar and wires list state, handlers and refresh', () => {
    setReady()
    mocks.listState = {
      ...mocks.listState,
      range: '30d',
      result: 'partial',
      type: 'cleanup',
      trigger: 'startup',
    }

    const markup = renderPage()

    expect(markup).toContain('role="note"')
    expect(markup).toContain('任务日志自动保留 30 天')
    expect(markup).toContain('最多可查看最近 30 天的记录')
    expect(markup).toContain('默认显示最近 7 天的记录')
    expect(markup).toContain('不是消息送达凭证')
    expect(markup).toContain('TOOLBAR')
    expect(markup.indexOf('role="note"')).toBeLessThan(markup.indexOf('TOOLBAR'))
    expect(mocks.toolbarProps).toMatchObject({
      range: '30d',
      result: 'partial',
      type: 'cleanup',
      trigger: 'startup',
      refreshing: false,
      onRangeChange: mocks.listHandlers.setRange,
      onTypeChange: mocks.listHandlers.setType,
      onTriggerChange: mocks.listHandlers.setTrigger,
      onResultChange: mocks.listHandlers.setResult,
      onResetFilters: mocks.listHandlers.resetFilters,
    })
    expect(
      typeof (mocks.toolbarProps?.filterTriggerRef as { current?: unknown } | undefined)?.current,
    ).toBe('object')
    expect(mocks.retryCalls[0]).toEqual({
      query: mocks.query,
      scope: {
        state: mocks.listState,
        localDate: '2026-12-25',
        timeZoneKey: 'iana:Asia/Shanghai',
      },
    })

    const onRefresh = mocks.toolbarProps?.onRefresh as (() => void) | undefined
    expect(typeof onRefresh).toBe('function')
    onRefresh?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: true })
    renderPage()
    expect(mocks.detailProps?.refreshToken).toBe(1)
  })

  it('marks refresh busy while fetching and guards refresh when the time basis is blocked', () => {
    setReady()
    mocks.query.isFetching = true
    renderPage()
    expect(mocks.toolbarProps?.refreshing).toBe(true)

    setSystemDate({ status: 'loading', timeZone: null, localDate: null })
    renderPage()
    expect(mocks.toolbarProps?.refreshing).toBe(true)
    const onRefresh = mocks.toolbarProps?.onRefresh as (() => void) | undefined
    onRefresh?.()
    expect(mocks.query.refetch).not.toHaveBeenCalled()
  })

  it('renders responsive card and table views with one shared read-only data set and pagination', () => {
    setReady([log, olderLog], 60, 2, 20)
    mocks.listState = { ...mocks.listState, page: 2, pageSize: 20 }

    const markup = renderPage()

    expect(markup).toContain(
      'role="status" aria-live="polite" class="sr-only">共 60 条任务日志</p>',
    )
    expect(markup).toContain('data-stub="task-log-table"')
    expect(markup).toContain('data-stub="task-log-card-list"')
    expect(markup).toContain('table-501,table-100')
    expect(markup).toContain('card-501,card-100')
    expect(markup).toContain('lg:hidden')
    expect(markup).toMatch(/class="hidden lg:flex lg:min-h-0"/)
    expect(markup).toContain('data-stub="pagination"')
    expect(markup).toContain('第 2 / 3 页')
    expect(mocks.tableProps).toMatchObject({
      logs: [log, olderLog],
      timeZone: SHANGHAI,
      filtered: false,
      activeId: null,
      onClearFilters: mocks.listHandlers.resetFilters,
    })
    expect(mocks.cardProps).toMatchObject({
      logs: [log, olderLog],
      timeZone: SHANGHAI,
      filtered: false,
      activeId: null,
      onClearFilters: mocks.listHandlers.resetFilters,
    })
    expect(mocks.detailProps?.timeZone).toBe(SHANGHAI)
    expect(mocks.detailProps?.refreshToken).toBe(0)
    expect(mocks.listTimeBases[0]).toEqual({
      localDate: '2026-12-25',
      timeZoneKey: 'iana:Asia/Shanghai',
    })
    expect(typeof mocks.tableProps?.onView).toBe('function')
    expect(typeof mocks.cardProps?.onView).toBe('function')
    expect(mocks.paginationProps).toMatchObject({
      label: '任务日志分页',
      page: 2,
      pageSize: 20,
      total: 60,
      pageSizeOptions: [20, 50, 100],
    })
    mocks.paginationProps?.onPageChange(3)
    expect(mocks.listHandlers.setPage).toHaveBeenCalledWith(3)
    mocks.paginationProps?.onPageSizeChange?.(50)
    expect(mocks.listHandlers.setPageSize).toHaveBeenCalledWith(50)
    expect(mocks.errorProps).toBeUndefined()
  })

  it('passes the active filter flag through and omits pagination when the result is empty', () => {
    setReady([], 0, 1, 20)
    mocks.listState = { ...mocks.listState, range: '14d', result: 'success', trigger: 'manual' }

    const markup = renderPage()

    expect(markup).toContain('共 0 条任务日志')
    expect(mocks.tableProps).toMatchObject({ logs: [], filtered: true })
    expect(mocks.cardProps).toMatchObject({ logs: [], filtered: true })
    expect(markup).not.toContain('data-stub="pagination"')
    expect(mocks.paginationProps).toBeUndefined()
    expect(mocks.errorProps).toBeUndefined()
  })
})

describe('TaskLogsPage loading and error states', () => {
  it('shows aligned table and card skeletons while loading without rows or pagination', () => {
    mocks.query.isPending = true
    mocks.query.isSuccess = false

    const markup = renderPage()

    expect(markup).toContain(TABLE_FILL_PAGE_CLASS)
    expect(markup).toContain(TABLE_FILL_BODY_CLASS)
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('data-slot="task-log-card-skeleton"')
    expect(markup.match(/data-slot="task-log-card-skeleton"/g)).toHaveLength(6)
    expect(markup).not.toContain('data-stub="task-log-table"')
    expect(markup).not.toContain('data-stub="task-log-card-list"')
    expect(markup).not.toContain('data-stub="pagination"')
    expect(markup).not.toContain('data-stub="query-error-state"')
    expect(markup).toContain('任务日志自动保留 30 天')
    expect(markup).toContain('TOOLBAR')
  })

  it('hides cached rows and shows a retryable error block when loading fails', () => {
    setReady([log], 60, 2, 20)
    mocks.query.isError = true
    mocks.query.error = new ApiError(500, 'internal_error')
    mocks.query.isFetching = false
    mocks.retryController = { showError: true, retrying: false, retry: vi.fn() }

    const markup = renderPage()

    expect(markup).toContain('任务日志加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(markup).toContain('重试')
    expect(markup).not.toContain(TABLE_FILL_PAGE_CLASS)
    expect(markup).not.toContain('table-501')
    expect(markup).not.toContain('card-501')
    expect(markup).not.toContain('data-slot="skeleton"')
    expect(markup).not.toContain('data-stub="pagination"')
    expect(markup).not.toContain('暂无任务日志')
    expect(mocks.errorProps).toMatchObject({
      title: '任务日志加载失败。',
      description: '请检查网络后重试。',
      retrying: false,
    })
    mocks.errorProps?.onRetry?.()
    expect(mocks.retryController.retry).toHaveBeenCalledTimes(1)
    expect(mocks.detailProps?.log).toBeNull()
  })

  it('maps only explicit time zone list errors to time zone error state and keeps generic 500s generic', () => {
    mocks.retryController = { showError: true, retrying: false, retry: vi.fn() }

    setReady([], 0, 1, 20)
    mocks.query.isError = true
    mocks.query.error = new ApiError(500, 'system_timezone_corrupted')
    const corrupted = renderPage()
    expect(corrupted).toContain('系统时区设置已损坏。')
    expect(corrupted).toContain(`href="${paths.systemSettings}"`)
    expect(corrupted).toContain('前往系统设置修复')
    expect(corrupted).not.toContain('任务日志加载失败。')

    mocks.errorProps = undefined
    setReady([], 0, 1, 20)
    mocks.query.isError = true
    mocks.query.error = new ApiError(500, 'system_timezone_unavailable')
    const unavailable = renderPage()
    expect(unavailable).toContain('系统时区暂时无法读取。')
    expect(unavailable).toContain('服务暂时不可用，请稍后重试。')
    expect(unavailable).not.toContain('前往系统设置修复')
    expect(unavailable).not.toContain('任务日志加载失败。')

    mocks.errorProps = undefined
    setReady([], 0, 1, 20)
    mocks.query.isError = true
    mocks.query.error = new ApiError(500, 'internal_error')
    const generic = renderPage()
    expect(generic).toContain('任务日志加载失败。')
    expect(generic).toContain('请检查网络后重试。')
    expect(generic).not.toContain('系统时区')
    expect(generic).not.toContain('前往系统设置修复')
  })
})

describe('TaskLogsPage detail focus and refresh flow', () => {
  it('opens detail from the clicked row, marks it active, refreshes it in place and clears on close', () => {
    setReady([log, olderLog], 60, 2, 20)
    const anchor = {} as HTMLElement
    renderPage()

    expect(mocks.detailProps?.log).toBeNull()
    expect(mocks.tableProps?.activeId).toBeNull()

    mocks.tableProps?.onView?.(log, anchor)
    expect(mocks.focus.resetDetailHandoff).toHaveBeenCalledTimes(1)
    expect(mocks.focus.captureOpener).toHaveBeenCalledWith(anchor)

    const openMarkup = renderPage()
    expect(openMarkup).toContain('TOOLBAR')
    expect(mocks.detailProps?.log).toEqual(log)
    expect(mocks.detailProps?.refreshToken).toBe(0)
    expect(mocks.tableProps?.activeId).toBe(log.id)
    expect(mocks.cardProps?.activeId).toBe(log.id)
    expect(mocks.focusCalls.at(-1)?.options).toEqual({ detail: true, form: false, delete: false })
    expect(mocks.focus.closeFocusHandler).toHaveBeenCalledWith('detail')
    expect(mocks.detailProps?.onCloseAutoFocus).toBe(mocks.focus.closeHandler)

    // 刷新列表会重取当前条件，同时让打开中的详情按当前编号重取，不关闭抽屉。
    const onRefresh = mocks.toolbarProps?.onRefresh as (() => void) | undefined
    onRefresh?.()
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: true })
    renderPage()
    expect(mocks.detailProps?.log).toEqual(log)
    expect(mocks.detailProps?.refreshToken).toBe(1)
    expect(mocks.tableProps?.activeId).toBe(log.id)

    mocks.detailProps?.onOpenChange(false)
    renderPage()
    expect(mocks.detailProps?.log).toBeNull()
    expect(mocks.tableProps?.activeId).toBeNull()
    expect(mocks.cardProps?.activeId).toBeNull()
    expect(mocks.focusCalls.at(-1)?.options).toEqual({ detail: false, form: false, delete: false })
  })
})

describe('TaskLogsPage manual trigger entry and detail handoff', () => {
  const openManual = () => {
    const actions = mocks.toolbarProps?.actions as
      ReactElement<{ onClick?: () => void }> | undefined
    expect(actions).toBeDefined()
    actions?.props.onClick?.()
    renderPage()
  }

  it('places an accessible manual trigger action in the toolbar and passes the system time zone', () => {
    setReady()
    renderPage()

    const actions = mocks.toolbarProps?.actions as ReactElement | undefined
    expect(actions).toBeDefined()
    const actionMarkup = renderToStaticMarkup(actions as ReactElement)
    expect(actionMarkup).toContain('手动触发')
    expect(actionMarkup).toContain('data-dialog-opener="true"')
    expect(actionMarkup).toContain('aria-haspopup="dialog"')
    expect(mocks.manualDialogProps).toMatchObject({
      open: false,
      systemTimeZone: SHANGHAI,
    })
    expect(typeof mocks.manualDialogProps?.onOpenChange).toBe('function')
    expect(typeof mocks.manualDialogProps?.onViewDetail).toBe('function')
    expect(mocks.manualFocusCalls).toHaveLength(1)
  })

  it('opens and closes the dialog while keeping the trigger opener restore path separate from detail focus', () => {
    setReady()
    renderPage()
    expect(mocks.manualDialogProps?.open).toBe(false)

    openManual()
    expect(mocks.manualFocus.captureOpener).toHaveBeenCalledTimes(1)
    expect(mocks.manualDialogProps?.open).toBe(true)
    expect(mocks.focus.captureOpener).not.toHaveBeenCalled()

    mocks.manualDialogProps?.onOpenChange(false)
    renderPage()
    expect(mocks.manualDialogProps?.open).toBe(false)

    const closeEvent = { preventDefault: vi.fn() } as unknown as Event
    mocks.manualDialogProps?.onCloseAutoFocus?.(closeEvent)
    expect(mocks.manualFocus.restoreFocus).toHaveBeenCalledWith(closeEvent)
    expect(closeEvent.preventDefault).not.toHaveBeenCalled()
  })

  it('hands off from the dialog to the existing detail sheet by exact id even when filters exclude it', () => {
    setReady()
    mocks.listState = { ...mocks.listState, trigger: 'schedule', result: 'failed' }
    renderPage()
    openManual()

    const detail = makeTaskLogDetail({
      id: 602,
      task_type: 'manual_domain_expiry_reminder',
      trigger_source: 'manual',
      runtime: 'worker',
      result: 'failed',
      error_code: 'unknown',
      summary: makeTaskLogSummaryFields({ sent: 0, failed: 2, domain_count: 2 }),
      steps: null,
      channels: [
        { channel_id: 7, type: 'webhook', status: 'failed', error_code: 'http_error' },
        { channel_id: 8, type: 'telegram', status: 'failed', error_code: 'timeout' },
      ],
    })
    mocks.manualDialogProps?.onViewDetail(detail)
    const handedOff = renderPage()

    expect(mocks.focus.resetDetailHandoff).toHaveBeenCalled()
    expect(mocks.focus.captureOpener).toHaveBeenCalled()
    expect(mocks.manualDialogProps?.open).toBe(false)
    expect(mocks.detailProps?.log).toMatchObject({
      id: 602,
      task_type: 'manual_domain_expiry_reminder',
      trigger_source: 'manual',
      result: 'failed',
      error_code: 'unknown',
    })
    expect(mocks.detailProps?.log).not.toHaveProperty('steps')
    expect(mocks.detailProps?.log).not.toHaveProperty('channels')
    expect(mocks.tableProps?.activeId).toBe(602)
    expect(mocks.cardProps?.activeId).toBe(602)
    expect(handedOff).toContain('TOOLBAR')

    const manualCloseEvent = { preventDefault: vi.fn() } as unknown as Event
    mocks.manualDialogProps?.onCloseAutoFocus?.(manualCloseEvent)
    expect(manualCloseEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(mocks.manualFocus.restoreFocus).not.toHaveBeenCalled()

    const nextCloseEvent = { preventDefault: vi.fn() } as unknown as Event
    mocks.manualDialogProps?.onCloseAutoFocus?.(nextCloseEvent)
    expect(mocks.manualFocus.restoreFocus).toHaveBeenCalledWith(nextCloseEvent)
    expect(nextCloseEvent.preventDefault).not.toHaveBeenCalled()
  })
})

describe('TaskLogsPage loading isolation', () => {
  it('does not reference the global loading layer', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../TaskLogsPage.tsx', import.meta.url)),
      'utf8',
    )
    expect(source).not.toContain('useGlobalLoading')
    expect(source).not.toContain('stores/loading')
  })
})

describe('TaskLogsPage system time zone, today snapshot and failure states', () => {
  it('uses the valid today response snapshot as the single display/filter basis and shows its local date', () => {
    mocks.listState = { ...mocks.listState, range: 'today' }
    const snapshot = { timeZone: NEW_YORK, localDate: '2026-12-24' }
    setReady([log], 1, 1, 20, snapshot)

    const markup = renderPage()

    expect(mocks.listTimeBases[0]).toEqual({
      localDate: '2026-12-25',
      timeZoneKey: 'iana:Asia/Shanghai',
    })
    expect(markup).toContain('今天按系统日期')
    expect(markup).toContain('>2026-12-24</time>')
    expect(mocks.tableProps?.timeZone).toEqual(NEW_YORK)
    expect(mocks.cardProps?.timeZone).toEqual(NEW_YORK)
    expect(mocks.detailProps?.timeZone).toEqual(NEW_YORK)
    expect(mocks.errorProps).toBeUndefined()
    expect(mocks.dateSyncCalls[0]).toEqual({
      systemBlocked: false,
      localDate: '2026-12-25',
      snapshot: '2026-12-24',
      snapshotTimeZoneKey: 'iana:America/New_York',
      timeZoneKey: 'iana:Asia/Shanghai',
      systemStale: false,
      retrySystemDate: mocks.systemDate.retry,
      refetchList: mocks.query.refetch,
      refetchOnTimeZoneChange: false,
    })
  })

  it('accepts fixed-offset zero snapshots for today display without falling back to the host zone', () => {
    mocks.listState = { ...mocks.listState, range: 'today' }
    const fixedZero: EffectiveTimeZone = { kind: 'fixed-offset', offsetMinutes: 0 }
    setReady([log], 1, 1, 20, { timeZone: fixedZero, localDate: '2026-12-25' })

    renderPage()

    expect(mocks.tableProps?.timeZone).toEqual(fixedZero)
    expect(mocks.cardProps?.timeZone).toEqual(fixedZero)
    expect(mocks.detailProps?.timeZone).toEqual(fixedZero)
  })

  it('uses the system effective time zone for rolling ranges and ignores any unexpected today field', () => {
    mocks.listState = { ...mocks.listState, range: '7d' }
    setReady([log], 1, 1, 20, { timeZone: NEW_YORK, localDate: '2026-12-24' })

    const markup = renderPage()

    expect(markup).not.toContain('今天按系统日期')
    expect(mocks.tableProps?.timeZone).toEqual(SHANGHAI)
    expect(mocks.cardProps?.timeZone).toEqual(SHANGHAI)
    expect(mocks.detailProps?.timeZone).toEqual(SHANGHAI)
    expect(mocks.dateSyncCalls[0]).toMatchObject({
      localDate: '2026-12-25',
      snapshot: null,
      snapshotTimeZoneKey: null,
      timeZoneKey: 'iana:Asia/Shanghai',
      refetchOnTimeZoneChange: false,
    })
  })

  it('passes null snapshot and time zone key while blocked so sync cancels pending rechecks', () => {
    setReady([log], 1, 1, 20, { timeZone: NEW_YORK, localDate: '2026-12-24' })
    setSystemDate({
      status: 'error',
      timeZone: null,
      localDate: null,
      errorKind: 'unavailable',
    })

    renderPage()

    expect(mocks.listTimeBases[0]).toBeNull()
    expect(mocks.tableProps).toBeUndefined()
    expect(mocks.cardProps).toBeUndefined()
    expect(mocks.detailProps?.timeZone).toBeNull()
    expect(mocks.dateSyncCalls[0]).toMatchObject({
      systemBlocked: true,
      localDate: null,
      snapshot: null,
      snapshotTimeZoneKey: null,
      timeZoneKey: null,
      refetchOnTimeZoneChange: false,
    })
  })

  it.each([
    ['missing', undefined],
    ['null timezone', { timeZone: null, localDate: '2026-12-25' }],
    [
      'invalid timezone',
      { timeZone: { kind: 'iana', name: 'Not/AZone' }, localDate: '2026-12-25' },
    ],
    ['invalid date', { timeZone: SHANGHAI, localDate: '2026-02-30' }],
    ['non-object', '2026-12-25'],
  ])(
    'treats %s today snapshot as a generic list failure instead of a time zone error',
    (_label, today) => {
      mocks.listState = { ...mocks.listState, range: 'today' }
      setReady([log], 1, 1, 20, today)

      const markup = renderPage()

      expect(markup).toContain('任务日志加载失败。')
      expect(markup).toContain('请检查网络后重试。')
      expect(markup).not.toContain('系统时区')
      expect(markup).not.toContain('前往系统设置修复')
      expect(markup).not.toContain('data-stub="task-log-table"')
      expect(markup).not.toContain('data-stub="task-log-card-list"')
      expect(markup).not.toContain('data-stub="pagination"')
      expect(mocks.errorProps).toMatchObject({
        title: '任务日志加载失败。',
        description: '请检查网络后重试。',
      })
      mocks.errorProps?.onRetry?.()
      expect(mocks.retryController.retry).toHaveBeenCalledTimes(1)
    },
  )

  it('shows the loading skeleton and keeps list queries disabled while system time zone is not ready', () => {
    setSystemDate({ status: 'loading', timeZone: null, localDate: null })

    const markup = renderPage()

    expect(mocks.listTimeBases[0]).toBeNull()
    expect(mocks.tableProps).toBeUndefined()
    expect(mocks.cardProps).toBeUndefined()
    expect(mocks.detailProps?.timeZone).toBeNull()
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toContain('data-stub="query-error-state"')
    expect(markup).toContain('任务日志自动保留 30 天')
    expect(markup).toContain('TOOLBAR')
  })

  it('shows the corrupted system time zone error with a repair link and retries system settings', () => {
    const retry = vi.fn()
    setSystemDate({
      status: 'error',
      timeZone: null,
      localDate: null,
      errorKind: 'corrupted',
      retry,
    })

    const markup = renderPage()

    expect(markup).toContain('系统时区设置已损坏。')
    expect(markup).toContain('请重新选择一个有效的时区并保存，以修复系统时区设置。')
    expect(markup).toContain(`href="${paths.systemSettings}"`)
    expect(markup).toContain('前往系统设置修复')
    expect(markup).not.toContain('data-stub="task-log-table"')
    expect(markup).not.toContain('data-stub="task-log-card-list"')
    expect(mocks.detailProps?.timeZone).toBeNull()
    expect(mocks.errorProps?.onRetry).toBe(retry)
    mocks.errorProps?.onRetry?.()
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('shows invalid data copy without a repair link when ready state has no usable date or zone', () => {
    setSystemDate({ status: 'ready', timeZone: SHANGHAI, localDate: null })

    const markup = renderPage()

    expect(markup).toContain('系统时区数据无效。')
    expect(markup).toContain('服务返回了无法识别的时区设置，请重试。')
    expect(markup).not.toContain('前往系统设置修复')
    expect(mocks.errorProps).toMatchObject({
      title: '系统时区数据无效。',
      description: '服务返回了无法识别的时区设置，请重试。',
    })
  })

  it('keeps stale cached system time zone rows visible with a compact, retryable refresh warning', () => {
    const retry = vi.fn()
    setSystemDate({
      status: 'ready',
      timeZone: SHANGHAI,
      localDate: '2026-12-25',
      stale: true,
      refreshErrorKind: 'network',
      retry,
    })
    setReady([log], 1, 1, 20)

    const markup = renderPage()

    expect(markup).toContain('data-stub="task-log-table"')
    expect(markup).toContain('table-501')
    expect(markup).toContain('未能刷新系统时区。')
    expect(markup).toContain('网络异常，未能刷新系统时区；当前显示上次同步的设置，可稍后重试。')
    expect(markup).toContain('data-variant="compact"')
    expect(mocks.errorProps?.onRetry).toBe(retry)
    expect(mocks.tableProps?.timeZone).toEqual(SHANGHAI)
  })

  it('updates list and open detail display time zone on same-date zone switch without losing detail state', () => {
    setReady([log], 1, 1, 20)
    renderPage()
    mocks.tableProps?.onView?.(log)
    const opened = renderPage()
    expect(opened).toContain('data-stub="task-log-table"')
    expect(mocks.detailProps?.log).toEqual(log)
    expect(mocks.detailProps?.timeZone).toEqual(SHANGHAI)

    const utc: EffectiveTimeZone = { kind: 'iana', name: 'UTC' }
    setSystemDate({ status: 'ready', timeZone: utc, localDate: '2026-12-25' })
    const switched = renderPage()

    expect(switched).toContain('data-stub="task-log-table"')
    expect(mocks.detailProps?.log).toEqual(log)
    expect(mocks.detailProps?.timeZone).toEqual(utc)
    expect(mocks.tableProps?.timeZone).toEqual(utc)
    expect(mocks.cardProps?.timeZone).toEqual(utc)
    expect(mocks.listTimeBases.at(-1)).toEqual({
      localDate: '2026-12-25',
      timeZoneKey: 'iana:UTC',
    })
    expect(mocks.retryCalls.at(-1)?.scope).toEqual({
      state: mocks.listState,
      localDate: '2026-12-25',
      timeZoneKey: 'iana:UTC',
    })
  })

  it('recovers from stale refresh warning and blocked time zone error once system settings recover', () => {
    setSystemDate({
      status: 'ready',
      timeZone: SHANGHAI,
      localDate: '2026-12-25',
      stale: true,
      refreshErrorKind: 'timeout',
    })
    setReady([log], 1, 1, 20)
    const staleMarkup = renderPage()
    expect(staleMarkup).toContain('未能刷新系统时区。')
    expect(staleMarkup).toContain('刷新系统时区超时；当前显示上次同步的设置，可稍后重试。')
    expect(staleMarkup).toContain('table-501')

    setSystemDate({ status: 'ready', timeZone: SHANGHAI, localDate: '2026-12-25' })
    const recoveredStale = renderPage()
    expect(recoveredStale).not.toContain('未能刷新系统时区。')
    expect(recoveredStale).toContain('table-501')
    expect(mocks.tableProps?.timeZone).toEqual(SHANGHAI)
    expect(mocks.retryCalls.at(-1)?.scope).toEqual({
      state: mocks.listState,
      localDate: '2026-12-25',
      timeZoneKey: 'iana:Asia/Shanghai',
    })

    setSystemDate({
      status: 'error',
      timeZone: null,
      localDate: null,
      errorKind: 'unavailable',
    })
    const blocked = renderPage()
    expect(blocked).toContain('系统时区暂时无法读取。')
    expect(blocked).not.toContain('前往系统设置修复')
    expect(blocked).not.toContain('table-501')

    setSystemDate({ status: 'ready', timeZone: NEW_YORK, localDate: '2026-12-25' })
    const recovered = renderPage()
    expect(recovered).not.toContain('系统时区暂时无法读取。')
    expect(recovered).toContain('table-501')
    expect(mocks.tableProps?.timeZone).toEqual(NEW_YORK)
    expect(mocks.listTimeBases.at(-1)).toEqual({
      localDate: '2026-12-25',
      timeZoneKey: 'iana:America/New_York',
    })
  })
})
