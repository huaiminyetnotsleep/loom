import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'
import type { TaskLogDetailDto, TaskLogSummaryDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { ApiError, taskLogDetailQueryKey } from '@/api'
import { notificationChannelsQueryKey } from '@/api/notifications'
import TaskLogsPage from '@/pages/TaskLogsPage'
import { TaskLogDetailSheet } from '../TaskLogDetailSheet'
import {
  deferred,
  makeTaskLogDetail,
  makeTaskLogSummary,
  makeTaskLogSummaryFields,
} from './fixtures'

const apiMocks = vi.hoisted(() => ({
  getTaskLog: vi.fn<(id: number) => Promise<TaskLogDetailDto>>(),
}))

const testHooks = vi.hoisted(() => {
  type StateSlot = { kind: 'state'; initialized: boolean; value: unknown }
  type RefSlot = { kind: 'ref'; initialized: boolean; ref: { current: unknown } }
  type EffectSlot = {
    kind: 'effect'
    initialized: boolean
    deps: readonly unknown[] | undefined
    cleanup: (() => void) | undefined
  }
  type Slot = StateSlot | RefSlot | EffectSlot
  type PendingEffect = { slot: EffectSlot; create: () => void | (() => void) }
  type QueryOptions = {
    queryKey: readonly unknown[]
    queryFn: () => Promise<TaskLogDetailDto>
    enabled?: boolean
    [key: string]: unknown
  }
  type QueryResult = Record<string, unknown> & {
    refetch: (options?: { cancelRefetch?: boolean }) => Promise<unknown>
  }
  type ButtonProps = ComponentProps<'button'> & { variant?: string; size?: string }

  type PageListState = {
    range: string
    type: string | null
    trigger: string | null
    result: string
    page: number
    pageSize: number
  }

  const state = {
    slots: [] as Slot[],
    slotIndex: 0,
    pendingEffects: [] as PendingEffect[],
    buttons: [] as ButtonProps[],
    client: null as QueryClient | null,
    observer: null as QueryObserver<TaskLogDetailDto> | null,
    observerSignature: '',
    unsubscribe: null as (() => void) | null,
    queryImpl: null as ((options: QueryOptions) => QueryResult) | null,
    page: {
      listState: {
        range: '7d',
        type: null,
        trigger: null,
        result: 'all',
        page: 1,
        pageSize: 20,
      } as PageListState,
      handlers: {
        setRange: () => undefined,
        setType: () => undefined,
        setTrigger: () => undefined,
        setResult: () => undefined,
        setPage: () => undefined,
        setPageSize: () => undefined,
        resetFilters: () => undefined,
      },
      query: {
        data: undefined as unknown,
        error: null as unknown,
        isError: false,
        isPending: true,
        isFetching: false,
        isSuccess: false,
        refetch: () => Promise.resolve(),
      },
      systemDate: {
        status: 'ready',
        timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
        localDate: '2026-12-25',
        errorKind: null,
        stale: false,
        refreshErrorKind: null,
        retrying: false,
        retry: () => undefined,
      },
      toolbarProps: undefined as Record<string, unknown> | undefined,
      tableProps: undefined as Record<string, unknown> | undefined,
      cardProps: undefined as Record<string, unknown> | undefined,
      focus: {
        captureOpener: () => undefined,
        resetDetailHandoff: () => undefined,
        closeHandler: () => undefined,
      },
    },
  }

  const reset = () => {
    state.slots = []
    state.slotIndex = 0
    state.pendingEffects = []
    state.buttons = []
    state.observer = null
    state.observerSignature = ''
    if (state.unsubscribe !== null) {
      state.unsubscribe()
      state.unsubscribe = null
    }
    state.client = null
    state.queryImpl = null
  }

  const beginRender = () => {
    state.slotIndex = 0
  }

  const createSlot = (kind: Slot['kind']): Slot => {
    if (kind === 'state') return { kind: 'state', initialized: false, value: undefined }
    if (kind === 'ref') return { kind: 'ref', initialized: false, ref: { current: undefined } }
    return { kind: 'effect', initialized: false, deps: undefined, cleanup: undefined }
  }

  const getSlot = (kind: Slot['kind']): Slot => {
    const index = state.slotIndex++
    const existing = state.slots[index]
    if (existing !== undefined) {
      if (existing.kind !== kind) {
        throw new Error(`hook slot ${index} expected ${kind}, got ${existing.kind}`)
      }
      return existing
    }
    const created = createSlot(kind)
    state.slots[index] = created
    return created
  }

  const useState = <T,>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
    const slot = getSlot('state') as StateSlot
    if (!slot.initialized) {
      slot.value = typeof initial === 'function' ? (initial as () => T)() : initial
      slot.initialized = true
    }
    const setValue = (next: T | ((prev: T) => T)) => {
      slot.value =
        typeof next === 'function' ? (next as (prev: T) => T)(slot.value as T) : (next as T)
    }
    return [slot.value as T, setValue]
  }

  const useRef = <T,>(initial: T): { current: T } => {
    const slot = getSlot('ref') as RefSlot
    if (!slot.initialized) {
      slot.ref.current = initial
      slot.initialized = true
    }
    return slot.ref as { current: T }
  }

  const useCallback = <T,>(callback: T): T => callback

  const useEffect = (create: () => void | (() => void), deps?: readonly unknown[]) => {
    const slot = getSlot('effect') as EffectSlot
    const changed =
      !slot.initialized ||
      deps === undefined ||
      slot.deps === undefined ||
      deps.length !== slot.deps.length ||
      deps.some((dep, index) => !Object.is(dep, slot.deps?.[index]))
    if (!changed) return
    slot.initialized = true
    slot.deps = deps
    const pendingIndex = state.pendingEffects.findIndex((pending) => pending.slot === slot)
    if (pendingIndex >= 0) state.pendingEffects[pendingIndex] = { slot, create }
    else state.pendingEffects.push({ slot, create })
  }

  const useSyncExternalStore = <T,>(_subscribe: unknown, getSnapshot: () => T): T => getSnapshot()

  const flushEffects = (strictEffects = false) => {
    const pending = state.pendingEffects
    state.pendingEffects = []
    for (const { slot, create } of pending) {
      const invoke = () => {
        if (typeof slot.cleanup === 'function') slot.cleanup()
        slot.cleanup = undefined
        const cleanup = create()
        slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
      }
      invoke()
      if (strictEffects) invoke()
    }
  }

  return {
    state,
    reset,
    beginRender,
    flushEffects,
    useState,
    useRef,
    useCallback,
    useEffect,
    useSyncExternalStore,
  }
})

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: testHooks.useState,
    useRef: testHooks.useRef,
    useCallback: testHooks.useCallback,
    useEffect: testHooks.useEffect,
    useSyncExternalStore: testHooks.useSyncExternalStore,
  }
})

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    getTaskLog: (id: number) => apiMocks.getTaskLog(id),
  }
})

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return {
    ...actual,
    useQueryClient: () => testHooks.state.client,
    useQuery: (options: {
      queryKey: readonly unknown[]
      queryFn: () => Promise<TaskLogDetailDto>
      enabled?: boolean
      [key: string]: unknown
    }) => {
      if (options.queryKey[0] === notificationChannelsQueryKey[0] && options.enabled !== true) {
        return {
          data: undefined,
          error: null,
          isError: false,
          isPending: true,
          isFetching: false,
          isSuccess: false,
          refetch: vi.fn(() => Promise.resolve()),
        }
      }
      if (testHooks.state.queryImpl === null) {
        throw new Error('query harness not initialized')
      }
      return testHooks.state.queryImpl(options)
    },
  }
})

vi.mock('@/components/ui/sheet', async () => {
  const { sheetTestStubs } = await import('@/components/shared/__tests__/sheet-stubs')
  return sheetTestStubs
})

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children?: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
  TooltipProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
}))

vi.mock('@/components/ui/button', () => ({
  Button: (props: ComponentProps<'button'> & { variant?: string; size?: string }) => {
    testHooks.state.buttons.push(props)
    const { variant, size, className, children, ...rest } = props
    return (
      <button {...rest} className={className} data-variant={variant} data-size={size} type="button">
        {children}
      </button>
    )
  },
}))

vi.mock('@/components/task-logs/use-task-log-list', () => ({
  useTaskLogList: () => ({
    state: testHooks.state.page.listState,
    ...testHooks.state.page.handlers,
    query: testHooks.state.page.query,
  }),
}))

vi.mock('@/components/system-settings/use-system-local-date', () => ({
  useSystemLocalDate: () => testHooks.state.page.systemDate,
}))

vi.mock('@/components/system-settings/use-system-date-sync', () => ({
  useSystemDateSync: () => undefined,
}))

vi.mock('@/components/shared/use-dialog-focus', () => ({
  useDialogFocus: () => ({
    captureOpener: () => undefined,
    restoreFocus: () => undefined,
  }),
  useDetailDialogFocus: () => ({
    captureOpener: testHooks.state.page.focus.captureOpener,
    resetDetailHandoff: testHooks.state.page.focus.resetDetailHandoff,
    closeFocusHandler: () => testHooks.state.page.focus.closeHandler,
  }),
}))

vi.mock('@/components/task-logs/TaskLogToolbar', () => ({
  TaskLogToolbar: (props: Record<string, unknown>) => {
    testHooks.state.page.toolbarProps = props
    return <div data-stub="task-log-toolbar" />
  },
}))

vi.mock('@/components/task-logs/TaskLogTable', () => ({
  TASK_LOG_TABLE_COLUMNS: [],
  TaskLogTable: (props: Record<string, unknown>) => {
    testHooks.state.page.tableProps = props
    const logs = (props.logs as TaskLogSummaryDto[] | undefined) ?? []
    return <div data-stub="task-log-table">{logs.map((log) => `table-${log.id}`).join(',')}</div>
  },
}))

vi.mock('@/components/task-logs/TaskLogCardList', () => ({
  TaskLogCardList: (props: Record<string, unknown>) => {
    testHooks.state.page.cardProps = props
    const logs = (props.logs as TaskLogSummaryDto[] | undefined) ?? []
    return <div data-stub="task-log-card-list">{logs.map((log) => `card-${log.id}`).join(',')}</div>
  },
}))

vi.mock('@/components/shared/Pagination', () => ({
  Pagination: () => <nav data-stub="pagination" />,
}))

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }
const summaryA = makeTaskLogSummary({
  id: 501,
  result: 'running',
  summary: null,
  finished_at: null,
  duration_ms: null,
})
const summaryB = makeTaskLogSummary({ id: 502, task_type: 'cleanup', trigger_source: 'startup' })

function makeDomainDetail(domainCount: number, overrides: Partial<TaskLogDetailDto> = {}) {
  return makeTaskLogDetail({
    summary: makeTaskLogSummaryFields({ domain_count: domainCount }),
    ...overrides,
  })
}

function initializeQueryHarness() {
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0, gcTime: Infinity } },
  })
  testHooks.state.client = client
  testHooks.state.queryImpl = (options) => {
    const normalized = { ...options, retryDelay: 0 }
    const signature = `${JSON.stringify(options.queryKey)}:${options.enabled !== false}`
    let observer = testHooks.state.observer
    if (observer === null) {
      observer = new QueryObserver<TaskLogDetailDto>(client, normalized)
      testHooks.state.observer = observer
      testHooks.state.unsubscribe = observer.subscribe(() => undefined)
      testHooks.state.observerSignature = signature
    } else if (testHooks.state.observerSignature !== signature) {
      observer.setOptions(normalized)
      testHooks.state.observerSignature = signature
    }
    return {
      ...observer.getCurrentResult(),
      refetch: (refetchOptions?: { cancelRefetch?: boolean }) => observer.refetch(refetchOptions),
    }
  }
}

function renderSheetElement(
  log: TaskLogSummaryDto | null,
  options: {
    onRefresh?: () => void
    refreshing?: boolean
    refreshToken?: number
    strictEffects?: boolean
    flush?: boolean
  } = {},
) {
  testHooks.beginRender()
  const markup = renderToStaticMarkup(
    <TaskLogDetailSheet
      log={log}
      timeZone={SHANGHAI}
      refreshToken={options.refreshToken}
      refreshing={options.refreshing}
      onRefresh={options.onRefresh ?? vi.fn()}
      onOpenChange={vi.fn()}
      onCloseAutoFocus={vi.fn()}
    />,
  )
  if (options.flush !== false) testHooks.flushEffects(options.strictEffects)
  return markup
}

function renderPageElement() {
  testHooks.beginRender()
  const markup = renderToStaticMarkup(<TaskLogsPage />)
  testHooks.flushEffects()
  return markup
}

function latestRefreshButton() {
  const candidates = testHooks.state.buttons.filter(
    (button) => button['aria-label'] === '刷新当前任务日志',
  )
  return candidates.at(-1)
}

function lastButtonWithoutRefreshLabel() {
  const candidates = testHooks.state.buttons.filter(
    (button) => button['aria-label'] !== '刷新当前任务日志',
  )
  return candidates.at(-1)
}

function setPageListReady(logs: TaskLogSummaryDto[]) {
  testHooks.state.page.query = {
    data: {
      logs,
      total: logs.length,
      page: 1,
      pageSize: 20,
      range: '7d',
      from: '2026-12-18T12:00:00.000Z',
      to: '2026-12-25T12:00:00.000Z',
    },
    error: null,
    isError: false,
    isPending: false,
    isFetching: false,
    isSuccess: true,
    refetch: vi.fn(() => Promise.resolve()),
  }
  testHooks.state.page.tableProps = undefined
  testHooks.state.page.cardProps = undefined
}

let originalWindow: PropertyDescriptor | undefined

beforeEach(() => {
  originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  if (originalWindow === undefined) {
    Object.defineProperty(globalThis, 'window', {
      value: {},
      configurable: true,
      writable: true,
    })
  }
  testHooks.reset()
  initializeQueryHarness()
  apiMocks.getTaskLog.mockReset()
  testHooks.state.page.listState = {
    range: '7d',
    type: null,
    trigger: null,
    result: 'all',
    page: 1,
    pageSize: 20,
  }
  testHooks.state.page.handlers = {
    setRange: vi.fn(),
    setType: vi.fn(),
    setTrigger: vi.fn(),
    setResult: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    resetFilters: vi.fn(),
  }
  testHooks.state.page.systemDate = {
    status: 'ready',
    timeZone: SHANGHAI,
    localDate: '2026-12-25',
    errorKind: null,
    stale: false,
    refreshErrorKind: null,
    retrying: false,
    retry: vi.fn(),
  }
  testHooks.state.page.focus = {
    captureOpener: vi.fn(),
    resetDetailHandoff: vi.fn(),
    closeHandler: vi.fn(),
  }
  testHooks.state.page.toolbarProps = undefined
  testHooks.state.page.tableProps = undefined
  testHooks.state.page.cardProps = undefined
  setPageListReady([summaryA, summaryB])
})

afterEach(() => {
  testHooks.reset()
  if (originalWindow === undefined) {
    Reflect.deleteProperty(globalThis, 'window')
  } else {
    Object.defineProperty(globalThis, 'window', originalWindow)
  }
  vi.useRealTimers()
})

describe('TaskLogDetailSheet browser branch stale cache isolation', () => {
  it('shows a loading skeleton first after reopening from a stale background 404 and keeps fresh 404 accurate', async () => {
    apiMocks.getTaskLog.mockResolvedValueOnce(makeDomainDetail(9))
    renderSheetElement(summaryA)
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.summary?.domain_count).toBe(9)
    })
    expect(renderSheetElement(summaryA)).toContain('到期域名 9 个')

    // 同 ID 后台刷新 404：当前会话内真实错误应准确显示为不存在/过期。
    apiMocks.getTaskLog.mockRejectedValueOnce(new ApiError(404, 'not_found'))
    await testHooks.state.observer?.refetch({ cancelRefetch: false })
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().isError).toBe(true)
    })
    const staleErrorMarkup = renderSheetElement(summaryA)
    expect(staleErrorMarkup).toContain('任务日志不存在或已过期')
    expect(staleErrorMarkup).not.toContain('到期域名 9 个')

    // 关闭后重开：TanStack 仍保留旧 data 与 isError/404 错误，新请求挂起首帧必须是骨架。
    renderSheetElement(null)
    const pending = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReturnValueOnce(pending.promise)
    const pendingMarkup = renderSheetElement(summaryA)
    expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(3)
    expect(pendingMarkup).toContain('加载中…')
    expect(pendingMarkup).toContain('role="status" aria-busy="true"')
    expect(pendingMarkup).not.toContain('到期域名 9 个')
    expect(pendingMarkup).not.toContain('任务日志不存在或已过期')
    expect(pendingMarkup).not.toContain('任务详情加载失败。')
    expect(pendingMarkup).not.toContain('重试')

    pending.reject(new ApiError(404, 'not_found'))
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().isFetching).toBe(false)
    })
    const fresh404Markup = renderSheetElement(summaryA)
    expect(fresh404Markup).toContain('任务日志不存在或已过期')
    expect(fresh404Markup).not.toContain('到期域名 9 个')
    expect(fresh404Markup).not.toContain('重试')
    expect(fresh404Markup).not.toContain('not_found')
    // 404 不自动重试：首轮 + 后台一轮 + 重开一轮，共 3 次。
    expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(3)
  })

  it('hides stale background 500 error and old detail on reopen, then shows retryable 500 and recovers', async () => {
    apiMocks.getTaskLog.mockResolvedValueOnce(makeDomainDetail(7))
    renderSheetElement(summaryA)
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.summary?.domain_count).toBe(7)
    })
    expect(renderSheetElement(summaryA)).toContain('到期域名 7 个')

    // 同 ID 后台刷新 500，耗尽 1+3 次自动重试；旧 data 仍在缓存中。
    apiMocks.getTaskLog.mockRejectedValue(new ApiError(500, 'internal_error'))
    await testHooks.state.observer?.refetch({ cancelRefetch: false })
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().isError).toBe(true)
    })
    expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(5)
    expect(testHooks.state.observer?.getCurrentResult().data?.summary?.domain_count).toBe(7)
    const fresh500Markup = renderSheetElement(summaryA)
    expect(fresh500Markup).toContain('任务详情加载失败。')
    expect(fresh500Markup).toContain('重试')
    expect(fresh500Markup).not.toContain('到期域名 7 个')

    renderSheetElement(null)
    apiMocks.getTaskLog.mockReset()
    const pending = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReturnValueOnce(pending.promise)
    apiMocks.getTaskLog.mockRejectedValue(new ApiError(500, 'internal_error'))
    const pendingMarkup = renderSheetElement(summaryA)
    expect(pendingMarkup).toContain('加载中…')
    expect(pendingMarkup).not.toContain('到期域名 7 个')
    expect(pendingMarkup).not.toContain('任务详情加载失败。')
    expect(pendingMarkup).not.toContain('重试')

    pending.reject(new ApiError(500, 'internal_error'))
    await vi.waitFor(() => {
      expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(4)
      expect(testHooks.state.observer?.getCurrentResult().isError).toBe(true)
    })
    testHooks.state.buttons = []
    const failedMarkup = renderSheetElement(summaryA)
    expect(failedMarkup).toContain('任务详情加载失败。')
    expect(failedMarkup).toContain('请检查网络后重试。')
    expect(failedMarkup).toContain('重试')
    expect(failedMarkup).not.toContain('到期域名 7 个')
    expect(failedMarkup).not.toContain('任务日志不存在或已过期')

    // 失败后可从重试按钮恢复；重试在途保留错误态并以语义禁用提示进行中。
    const retryButton = lastButtonWithoutRefreshLabel()
    expect(retryButton).toBeDefined()
    apiMocks.getTaskLog.mockReset()
    const retryPending = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReturnValueOnce(retryPending.promise)
    ;(retryButton?.onClick as (() => void) | undefined)?.()
    const retryingMarkup = renderSheetElement(summaryA)
    expect(retryingMarkup).toContain('任务详情加载失败。')
    expect(retryingMarkup).not.toContain('到期域名 7 个')
    expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(1)
    expect(testHooks.state.buttons.at(-1)?.['aria-disabled']).toBe(true)
    expect(testHooks.state.buttons.at(-1)?.['disabled']).toBeUndefined()

    retryPending.resolve(makeDomainDetail(3))
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.summary?.domain_count).toBe(3)
    })
    const recoveredMarkup = renderSheetElement(summaryA)
    expect(recoveredMarkup).toContain('到期域名 3 个')
    expect(recoveredMarkup).not.toContain('到期域名 7 个')
    expect(recoveredMarkup).not.toContain('任务详情加载失败。')
  })

  it('isolates A/B switches, late responses, rapid reopen and StrictMode double render/effect', async () => {
    // 先打开 A（请求挂起），切到 B；B 完成后 A 的迟到响应只写入 A 缓存，不串到 B。
    const pendingA = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReturnValueOnce(pendingA.promise)
    const initialA = renderSheetElement(summaryA)
    expect(initialA).toContain('加载中…')
    const pendingB = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReturnValueOnce(pendingB.promise)
    const initialB = renderSheetElement(summaryB)
    expect(initialB).toContain('加载中…')
    expect(initialB).not.toContain('到期域名 1 个')
    pendingB.resolve(makeDomainDetail(2, { id: 502 }))
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.id).toBe(502)
    })
    const loadedB = renderSheetElement(summaryB)
    expect(loadedB).toContain('到期域名 2 个')

    pendingA.resolve(makeDomainDetail(4, { id: 501 }))
    await vi.waitFor(() => {
      expect(testHooks.state.client?.getQueryData(taskLogDetailQueryKey(501))).toBeDefined()
    })
    const bAfterLateA = renderSheetElement(summaryB)
    expect(bAfterLateA).toContain('到期域名 2 个')
    expect(bAfterLateA).not.toContain('到期域名 4 个')

    // 切回 A：旧 A 缓存不能直接露出，必须等新会话结果。
    const pendingA2 = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReturnValueOnce(pendingA2.promise)
    const loadingA2 = renderSheetElement(summaryA)
    expect(loadingA2).toContain('加载中…')
    expect(loadingA2).not.toContain('到期域名 4 个')
    expect(loadingA2).not.toContain('到期域名 2 个')
    pendingA2.resolve(makeDomainDetail(5, { id: 501 }))
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.summary?.domain_count).toBe(5)
    })
    const loadedA2 = renderSheetElement(summaryA)
    expect(loadedA2).toContain('到期域名 5 个')
    expect(loadedA2).not.toContain('到期域名 4 个')
    expect(loadedA2).not.toContain('到期域名 2 个')

    // 快速关闭/重开：旧详情不闪出；同一次在途请求最终只结算一次。
    renderSheetElement(null)
    const rapidPending = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReturnValueOnce(rapidPending.promise)
    const reopened = renderSheetElement(summaryA)
    expect(reopened).toContain('加载中…')
    expect(reopened).not.toContain('到期域名 5 个')
    renderSheetElement(null)
    const reopenedAgain = renderSheetElement(summaryA)
    expect(reopenedAgain).toContain('加载中…')
    expect(reopenedAgain).not.toContain('到期域名 5 个')
    rapidPending.resolve(makeDomainDetail(6, { id: 501 }))
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.summary?.domain_count).toBe(6)
    })
    expect(renderSheetElement(summaryA)).toContain('到期域名 6 个')

    // StrictMode 双渲染 + effect setup/cleanup/setup 不重置基线、不重复刷新。
    const callsBeforeStrict = apiMocks.getTaskLog.mock.calls.length
    renderSheetElement(summaryA, { flush: false })
    renderSheetElement(summaryA, { flush: false })
    testHooks.flushEffects(true)
    expect(apiMocks.getTaskLog.mock.calls.length).toBe(callsBeforeStrict)

    // 刷新 token 变化在 StrictMode 副作用重放中仍只触发一次请求。
    const tokenPending = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReturnValueOnce(tokenPending.promise)
    testHooks.beginRender()
    renderToStaticMarkup(
      <TaskLogDetailSheet
        log={summaryA}
        timeZone={SHANGHAI}
        refreshToken={1}
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onCloseAutoFocus={vi.fn()}
      />,
    )
    testHooks.flushEffects(true)
    await vi.waitFor(() => {
      expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(callsBeforeStrict + 1)
    })
    expect(apiMocks.getTaskLog).toHaveBeenLastCalledWith(501)
    tokenPending.resolve(makeDomainDetail(7, { id: 501 }))
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.summary?.domain_count).toBe(7)
    })
    expect(renderSheetElement(summaryA, { refreshToken: 1 })).toContain('到期域名 7 个')
  })

  it('keeps window-focus style background refetches updating fresh data and errors without disabling focus refetch', async () => {
    apiMocks.getTaskLog.mockResolvedValueOnce(makeDomainDetail(2, { id: 501 }))
    renderSheetElement(summaryA)
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.summary?.domain_count).toBe(2)
    })
    expect(renderSheetElement(summaryA)).toContain('到期域名 2 个')
    expect(testHooks.state.observer?.options.refetchOnWindowFocus).not.toBe(false)

    // 模拟窗口聚焦成功的后台重取：本会话新成功必须展示最新值。
    apiMocks.getTaskLog.mockResolvedValueOnce(makeDomainDetail(8, { id: 501 }))
    await testHooks.state.observer?.refetch({ cancelRefetch: false })
    const updated = renderSheetElement(summaryA)
    expect(updated).toContain('到期域名 8 个')
    expect(updated).not.toContain('到期域名 2 个')

    // 模拟聚焦失败：本会话新错误准确显示，不被旧详情掩盖。
    apiMocks.getTaskLog.mockRejectedValueOnce(new ApiError(404, 'not_found'))
    await testHooks.state.observer?.refetch({ cancelRefetch: false })
    const failed = renderSheetElement(summaryA)
    expect(failed).toContain('任务日志不存在或已过期')
    expect(failed).not.toContain('到期域名 8 个')
    expect(failed).not.toContain('重试')
  })
})

describe('TaskLogDetailSheet drawer refresh button', () => {
  it('is accessible inside the drawer, stays focusable while busy and ignores repeat clicks', async () => {
    apiMocks.getTaskLog.mockResolvedValueOnce(makeDomainDetail(2, { id: 501 }))
    renderSheetElement(summaryA)
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.id).toBe(501)
    })
    const onRefresh = vi.fn()
    const markup = renderSheetElement(summaryA, { onRefresh })
    expect(markup).toContain('aria-label="刷新当前任务日志"')
    const button = latestRefreshButton()
    expect(button).toBeDefined()
    expect(button?.['aria-disabled']).toBeUndefined()
    expect(button?.['disabled']).toBeUndefined()
    ;(button?.onClick as (() => void) | undefined)?.()
    expect(onRefresh).toHaveBeenCalledTimes(1)

    // 刷新中：语义禁用 + 忙碌，不原生 disabled，点击被忽略。
    const busyMarkup = renderSheetElement(summaryA, { onRefresh, refreshing: true })
    expect(busyMarkup).toContain('aria-disabled="true"')
    expect(busyMarkup).toContain('aria-busy="true"')
    expect(busyMarkup).not.toMatch(/<button[^>]*aria-label="刷新当前任务日志"[^>]*disabled=""/)
    const busyButton = latestRefreshButton()
    expect(busyButton?.['aria-disabled']).toBe(true)
    expect(busyButton?.['aria-busy']).toBe(true)
    expect(busyButton?.['disabled']).toBeUndefined()
    ;(busyButton?.onClick as (() => void) | undefined)?.()
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('drives the real page refresh from the drawer button once, keeps drawer open and updates latest detail even when filtered out', async () => {
    const runningDetail = makeDomainDetail(2, {
      id: 501,
      result: 'running',
      summary: null,
      finished_at: null,
      duration_ms: null,
      steps: null,
    })
    const otherLog = makeTaskLogSummary({
      id: 600,
      summary: makeTaskLogSummaryFields({ domain_count: 99 }),
    })
    setPageListReady([summaryA])
    apiMocks.getTaskLog.mockResolvedValueOnce(runningDetail)

    renderPageElement()
    const tableProps = testHooks.state.page.tableProps
    const onView = tableProps?.onView as
      ((log: TaskLogSummaryDto, anchor?: HTMLElement | null) => void) | undefined
    expect(onView).toBeTypeOf('function')
    onView?.(summaryA)
    const openMarkup = renderPageElement()
    expect(openMarkup).toContain('加载中…')
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.id).toBe(501)
    })
    const loadedMarkup = renderPageElement()
    expect(loadedMarkup).toContain('执行中')
    expect(loadedMarkup).toContain('任务仍在执行，尚未记录最终结果。')

    const refreshButton = latestRefreshButton()
    expect(refreshButton).toBeDefined()
    expect(refreshButton?.['aria-disabled']).toBeUndefined()
    const listRefetch = testHooks.state.page.query.refetch as ReturnType<typeof vi.fn>
    expect(listRefetch).toHaveBeenCalledTimes(0)

    // 从抽屉按钮真实触发：同一 tick 连点两次也只触发一次列表刷新与一次详情刷新。
    const listRefreshPending = deferred<unknown>()
    listRefetch.mockReturnValueOnce(listRefreshPending.promise)
    const detailRefreshPending = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReturnValueOnce(detailRefreshPending.promise)
    ;(refreshButton?.onClick as (() => void) | undefined)?.()
    ;(refreshButton?.onClick as (() => void) | undefined)?.()
    expect(listRefetch).toHaveBeenCalledTimes(1)
    expect(listRefetch).toHaveBeenCalledWith({ cancelRefetch: true })
    expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(1)

    // 列表仍在刷新：抽屉保持打开，刷新按钮语义禁用、不丢焦点，重复点击不生效。
    testHooks.state.page.query.isFetching = true
    const listRefreshingMarkup = renderPageElement()
    expect(listRefreshingMarkup).toContain('执行中')
    const listBusyButton = latestRefreshButton()
    expect(listBusyButton?.['aria-disabled']).toBe(true)
    expect(listBusyButton?.['aria-busy']).toBe(true)
    expect(listBusyButton?.['disabled']).toBeUndefined()
    ;(listBusyButton?.onClick as (() => void) | undefined)?.()
    expect(listRefetch).toHaveBeenCalledTimes(1)
    expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(2)
    expect(apiMocks.getTaskLog).toHaveBeenLastCalledWith(501)

    // 详情刷新在途：旧详情保留（不是新打开的清空态），刷新入口持续忙碌。
    testHooks.state.page.query.isFetching = false
    testHooks.state.page.query.data = {
      logs: [otherLog],
      total: 1,
      page: 1,
      pageSize: 20,
      range: '7d',
      from: '2026-12-18T12:00:00.000Z',
      to: '2026-12-25T12:00:00.000Z',
    }
    const detailPendingMarkup = renderPageElement()
    expect(detailPendingMarkup).toContain('执行中')
    expect(detailPendingMarkup).toContain('任务仍在执行，尚未记录最终结果。')
    const detailBusyButton = latestRefreshButton()
    expect(detailBusyButton?.['aria-disabled']).toBe(true)
    expect(detailBusyButton?.['aria-busy']).toBe(true)
    expect(detailBusyButton?.['disabled']).toBeUndefined()

    // 刷新结果晚到：详情按原 ID 501 更新为最终状态；即使列表筛选已不含 501 也不串到 600。
    listRefreshPending.resolve(undefined)
    detailRefreshPending.resolve(
      makeDomainDetail(6, {
        id: 501,
        result: 'success',
        finished_at: '2026-12-25T12:00:05.000Z',
        duration_ms: 5000,
      }),
    )
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.result).toBe('success')
    })
    const finalMarkup = renderPageElement()
    expect(finalMarkup).toContain('成功')
    expect(finalMarkup).toContain('到期域名 6 个')
    expect(finalMarkup).not.toContain('到期域名 99 个')
    expect(finalMarkup).not.toContain('任务仍在执行，尚未记录最终结果。')
    expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(2)
    expect(apiMocks.getTaskLog).toHaveBeenNthCalledWith(1, 501)
    expect(apiMocks.getTaskLog).toHaveBeenNthCalledWith(2, 501)
    expect(apiMocks.getTaskLog).not.toHaveBeenCalledWith(600)
    expect(testHooks.state.page.focus.closeHandler).not.toHaveBeenCalled()
    expect(finalMarkup).not.toContain('任务日志不存在或已过期')
  })

  it('keeps accurate 404 unavailable and 500 retryable states after drawer-triggered refresh', async () => {
    setPageListReady([summaryA])
    apiMocks.getTaskLog.mockResolvedValueOnce(makeDomainDetail(2, { id: 501 }))
    renderPageElement()
    const onView = testHooks.state.page.tableProps?.onView as
      ((log: TaskLogSummaryDto, anchor?: HTMLElement | null) => void) | undefined
    onView?.(summaryA)
    renderPageElement()
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.id).toBe(501)
    })
    renderPageElement()
    const refreshButton = latestRefreshButton()
    expect(refreshButton).toBeDefined()

    // 抽屉按钮触发的刷新返回 404：准确显示不存在/过期，不自动重试也不显示重试按钮。
    apiMocks.getTaskLog.mockRejectedValueOnce(new ApiError(404, 'not_found'))
    ;(refreshButton?.onClick as (() => void) | undefined)?.()
    renderPageElement()
    await vi.waitFor(() => {
      expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(2)
      expect(testHooks.state.observer?.getCurrentResult().isFetching).toBe(false)
    })
    let markup = renderPageElement()
    expect(markup).toContain('任务日志不存在或已过期')
    expect(markup).not.toContain('重试')
    expect(markup).not.toContain('到期域名 2 个')
    expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(2)

    // 再次从抽屉按钮刷新并遇到 500：耗尽自动重试后显示可重试错误，手动重试成功恢复。
    const secondRefresh = latestRefreshButton()
    apiMocks.getTaskLog.mockRejectedValue(new ApiError(500, 'internal_error'))
    ;(secondRefresh?.onClick as (() => void) | undefined)?.()
    renderPageElement()
    await vi.waitFor(() => {
      expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(6)
      expect(testHooks.state.observer?.getCurrentResult().isError).toBe(true)
    })
    testHooks.state.buttons = []
    markup = renderPageElement()
    expect(markup).toContain('任务详情加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(markup).toContain('重试')
    expect(markup).not.toContain('任务日志不存在或已过期')
    expect(markup).not.toContain('到期域名 2 个')
    const retryButton = lastButtonWithoutRefreshLabel()
    expect(retryButton).toBeDefined()
    const retryPending = deferred<TaskLogDetailDto>()
    apiMocks.getTaskLog.mockReset()
    apiMocks.getTaskLog.mockReturnValueOnce(retryPending.promise)
    ;(retryButton?.onClick as (() => void) | undefined)?.()
    const retryingMarkup = renderPageElement()
    expect(retryingMarkup).toContain('任务详情加载失败。')
    expect(retryingMarkup).not.toContain('到期域名 2 个')
    expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(1)
    retryPending.resolve(makeDomainDetail(8, { id: 501 }))
    await vi.waitFor(() => {
      expect(testHooks.state.observer?.getCurrentResult().data?.summary?.domain_count).toBe(8)
    })
    markup = renderPageElement()
    expect(markup).toContain('到期域名 8 个')
    expect(markup).not.toContain('任务详情加载失败。')
    expect(markup).not.toContain('任务日志不存在或已过期')
  })
})
