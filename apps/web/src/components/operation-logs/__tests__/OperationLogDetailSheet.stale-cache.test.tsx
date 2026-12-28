import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  onlineManager,
} from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { OperationLogDetailDto, OperationLogSummaryDto } from '@loom/contracts/operation-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { ApiError, operationLogDetailQueryKey } from '@/api'
import { OperationLogDetailSheet } from '../OperationLogDetailSheet'
import { shouldRetryOperationLogDetail } from '../operation-log-query'
import { makeOperationLogDetail, makeOperationLogSummary } from './fixtures'

const apiMocks = vi.hoisted(() => ({
  getOperationLog: vi.fn<(id: number) => Promise<OperationLogDetailDto>>(),
}))

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    getOperationLog: (id: number) => apiMocks.getOperationLog(id),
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

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const summary = makeOperationLogSummary({ id: 101, object_name: 'example.com' })
const summary113 = makeOperationLogSummary({ id: 113, object_name: 'second.example.com' })

function makeDetail(objectName: string, id = summary.id): OperationLogDetailDto {
  return makeOperationLogDetail({ id, object_name: objectName })
}

type RetryDelay = number | ((failureCount: number, error: unknown) => number)

interface QueryHarnessOptions {
  summary?: OperationLogSummaryDto
  retryDelay?: RetryDelay
}

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }
const NEW_YORK: EffectiveTimeZone = { kind: 'iana', name: 'America/New_York' }

function createQueryHarness(options: QueryHarnessOptions = {}) {
  const activeSummary = options.summary ?? summary
  const retryDelay = options.retryDelay ?? 0
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay, gcTime: Infinity } },
  })
  const queryOptions = (enabled: boolean) => ({
    queryKey: operationLogDetailQueryKey(activeSummary.id),
    queryFn: () => apiMocks.getOperationLog(activeSummary.id),
    retry: shouldRetryOperationLogDetail,
    retryDelay,
    enabled,
  })
  const observer = new QueryObserver<OperationLogDetailDto>(client, queryOptions(true))
  const unsubscribe = observer.subscribe(() => {})
  const setOpen = (open: boolean) => {
    observer.setOptions(queryOptions(open))
  }
  const render = (open = true, timeZone: EffectiveTimeZone | null = SHANGHAI) => {
    const log = open ? activeSummary : null
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <OperationLogDetailSheet
          log={log}
          timeZone={timeZone}
          onOpenChange={vi.fn()}
          onCloseAutoFocus={vi.fn()}
        />
      </QueryClientProvider>,
    )
  }
  const close = () => setOpen(false)
  const reopen = () => setOpen(true)
  const cleanup = () => {
    unsubscribe()
    client.clear()
  }
  return { client, observer, render, close, reopen, cleanup }
}

beforeEach(() => {
  apiMocks.getOperationLog.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('OperationLogDetailSheet stale cache handling with a real QueryClient', () => {
  it('hides previously cached detail while the same record is revalidating and after it returns 404', async () => {
    apiMocks.getOperationLog.mockResolvedValueOnce(makeDetail('old.example.com'))
    const harness = createQueryHarness()
    try {
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().data?.object_name).toBe('old.example.com')
      })
      expect(harness.render()).toContain('old.example.com')
      expect(harness.render()).toContain('aria-label="复制 IP 地址 203.0.113.10"')
      expect(harness.render()).not.toContain('操作记录不存在或已过期')

      // 关闭后重新打开同一条：真实查询状态保留旧 data 且为 success + fetching，
      // 本轮请求挂起期间不能展示旧名称、旧明细时间或旧 IP 的复制入口。
      harness.close()
      const pending = deferred<OperationLogDetailDto>()
      apiMocks.getOperationLog.mockReturnValueOnce(pending.promise)
      harness.reopen()
      await vi.waitFor(() => {
        expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(2)
      })
      const pendingState = harness.client.getQueryState<OperationLogDetailDto>(
        operationLogDetailQueryKey(summary.id),
      )
      expect(pendingState?.status).toBe('success')
      expect(pendingState?.fetchStatus).toBe('fetching')
      expect(pendingState?.data?.object_name).toBe('old.example.com')
      const pendingMarkup = harness.render()
      expect(pendingMarkup).toContain('加载中…')
      expect(pendingMarkup).not.toContain('old.example.com')
      expect(pendingMarkup).not.toContain('操作时间')
      expect(pendingMarkup).not.toContain('aria-label="复制 IP 地址')
      expect(pendingMarkup).not.toContain('操作详情加载失败。')

      pending.reject(new ApiError(404, 'not_found'))
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().isError).toBe(true)
      })
      expect(harness.observer.getCurrentResult().data?.object_name).toBe('old.example.com')
      expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(2)
      const expiredMarkup = harness.render()
      expect(expiredMarkup).toContain('操作记录不存在或已过期')
      expect(expiredMarkup).toContain('该操作记录可能已超过 30 天保留期，无法再查看。')
      expect(expiredMarkup).not.toContain('old.example.com')
      expect(expiredMarkup).not.toContain('aria-label="复制 IP 地址')
      expect(expiredMarkup).not.toContain('重试')
      expect(expiredMarkup).not.toContain('not_found')

      // 再次关闭并重新打开：过期结论对应的旧缓存仍在，重验请求在途时也不能短暂显示旧详情。
      harness.close()
      const revalidating = deferred<OperationLogDetailDto>()
      apiMocks.getOperationLog.mockReturnValueOnce(revalidating.promise)
      harness.reopen()
      await vi.waitFor(() => {
        expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(3)
      })
      const revalidatingMarkup = harness.render()
      expect(revalidatingMarkup).toContain('操作记录不存在或已过期')
      expect(revalidatingMarkup).not.toContain('old.example.com')
      expect(revalidatingMarkup).not.toContain('重试')
      revalidating.reject(new ApiError(404, 'not_found'))
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().isFetching).toBe(false)
      })
      expect(harness.render()).not.toContain('old.example.com')
    } finally {
      harness.cleanup()
    }
  })

  it('keeps loading through a 500 automatic retry gap and shows the renewed detail after retry succeeds', async () => {
    vi.useFakeTimers()
    apiMocks.getOperationLog.mockResolvedValueOnce(makeDetail('old.example.com', 113))
    const harness = createQueryHarness({ summary: summary113, retryDelay: 5_000 })
    try {
      await vi.advanceTimersByTimeAsync(0)
      expect(harness.observer.getCurrentResult().data?.object_name).toBe('old.example.com')
      expect(harness.render()).toContain('old.example.com')

      // 113 关闭重开：首轮返回 500，真实状态仍是旧缓存的 success + fetching，进入自动重试等待间隔。
      harness.close()
      apiMocks.getOperationLog.mockRejectedValueOnce(new ApiError(500, 'internal_error'))
      harness.reopen()
      await vi.advanceTimersByTimeAsync(0)
      const gapState = harness.client.getQueryState<OperationLogDetailDto>(
        operationLogDetailQueryKey(summary113.id),
      )
      expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(2)
      expect(gapState?.status).toBe('success')
      expect(gapState?.fetchStatus).toBe('fetching')
      expect(gapState?.data?.object_name).toBe('old.example.com')
      expect(gapState?.fetchFailureCount).toBe(1)
      const gapMarkup = harness.render()
      expect(gapMarkup).toContain('加载中…')
      expect(gapMarkup).not.toContain('old.example.com')
      expect(gapMarkup).not.toContain('操作时间')
      expect(gapMarkup).not.toContain('aria-label="复制 IP 地址')
      expect(gapMarkup).not.toContain('操作详情加载失败。')

      // 自动重试发出后请求挂起：仍不展示旧详情，直到本次重试成功。
      const retryPending = deferred<OperationLogDetailDto>()
      apiMocks.getOperationLog.mockReturnValueOnce(retryPending.promise)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(3)
      const retryingMarkup = harness.render()
      expect(retryingMarkup).toContain('加载中…')
      expect(retryingMarkup).not.toContain('old.example.com')
      expect(retryingMarkup).not.toContain('aria-label="复制 IP 地址')

      retryPending.resolve(makeDetail('new.example.com', 113))
      await vi.advanceTimersByTimeAsync(0)
      const recoveredState = harness.client.getQueryState<OperationLogDetailDto>(
        operationLogDetailQueryKey(summary113.id),
      )
      expect(recoveredState?.status).toBe('success')
      expect(recoveredState?.fetchStatus).toBe('idle')
      const recoveredMarkup = harness.render()
      expect(recoveredMarkup).toContain('new.example.com')
      expect(recoveredMarkup).not.toContain('old.example.com')
      expect(recoveredMarkup).not.toContain('加载中…')
    } finally {
      harness.cleanup()
      vi.useRealTimers()
    }
  })

  it('hides cached detail while an offline reopen request is paused and until its new detail arrives', async () => {
    apiMocks.getOperationLog.mockResolvedValueOnce(makeDetail('old.example.com'))
    const harness = createQueryHarness()
    try {
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().data?.object_name).toBe('old.example.com')
      })
      expect(harness.render()).toContain('old.example.com')

      harness.close()
      onlineManager.setOnline(false)
      const pending = deferred<OperationLogDetailDto>()
      apiMocks.getOperationLog.mockReturnValueOnce(pending.promise)
      harness.reopen()
      await vi.waitFor(() => {
        expect(
          harness.client.getQueryState<OperationLogDetailDto>(
            operationLogDetailQueryKey(summary.id),
          )?.fetchStatus,
        ).toBe('paused')
      })
      const pausedState = harness.client.getQueryState<OperationLogDetailDto>(
        operationLogDetailQueryKey(summary.id),
      )
      expect(pausedState?.status).toBe('success')
      expect(pausedState?.data?.object_name).toBe('old.example.com')
      expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(1)
      const pausedMarkup = harness.render()
      expect(pausedMarkup).toContain('加载中…')
      expect(pausedMarkup).not.toContain('old.example.com')
      expect(pausedMarkup).not.toContain('aria-label="复制 IP 地址')

      onlineManager.setOnline(true)
      // 服务端渲染不挂载 QueryClientProvider 的在线监听，手动触发与浏览器恢复联网相同的查询继续。
      harness.client.getQueryCache().onOnline()
      await vi.waitFor(() => {
        expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(2)
      })
      const resumedMarkup = harness.render()
      expect(resumedMarkup).toContain('加载中…')
      expect(resumedMarkup).not.toContain('old.example.com')
      pending.resolve(makeDetail('new.example.com'))
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().data?.object_name).toBe('new.example.com')
      })
      const recoveredMarkup = harness.render()
      expect(recoveredMarkup).toContain('new.example.com')
      expect(recoveredMarkup).not.toContain('old.example.com')
    } finally {
      onlineManager.setOnline(true)
      harness.cleanup()
    }
  })

  it.each([
    { label: '5xx', makeError: () => new ApiError(500, 'internal_error') },
    { label: 'network', makeError: () => new TypeError('Failed to fetch') },
  ])(
    'shows retryable failure instead of cached detail after $label retries are exhausted and recovers on retry',
    async ({ makeError }) => {
      apiMocks.getOperationLog.mockResolvedValueOnce(makeDetail('old.example.com'))
      const harness = createQueryHarness()
      try {
        await vi.waitFor(() => {
          expect(harness.observer.getCurrentResult().data?.object_name).toBe('old.example.com')
        })
        expect(harness.render()).toContain('old.example.com')

        harness.close()
        apiMocks.getOperationLog.mockRejectedValue(makeError())
        harness.reopen()
        await vi.waitFor(() => {
          expect(harness.observer.getCurrentResult().isError).toBe(true)
        })
        // 首轮 + 3 次自动重试耗尽，旧 data 仍留在缓存中。
        expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(5)
        expect(harness.observer.getCurrentResult().data?.object_name).toBe('old.example.com')
        const failedMarkup = harness.render()
        expect(failedMarkup).toContain('操作详情加载失败。')
        expect(failedMarkup).toContain('请检查网络后重试。')
        expect(failedMarkup).toContain('重试')
        expect(failedMarkup).not.toContain('old.example.com')
        expect(failedMarkup).not.toContain('操作记录不存在或已过期')

        // 手动重试在途期间保留错误态，不闪回旧缓存；成功后显示新数据。
        const retryDeferred = deferred<OperationLogDetailDto>()
        apiMocks.getOperationLog.mockReturnValueOnce(retryDeferred.promise)
        const retryPromise = harness.observer.refetch({ cancelRefetch: false })
        await vi.waitFor(() => {
          expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(6)
        })
        const retryingMarkup = harness.render()
        expect(retryingMarkup).toContain('操作详情加载失败。')
        expect(retryingMarkup).not.toContain('old.example.com')
        retryDeferred.resolve(makeDetail('new.example.com'))
        await retryPromise
        await vi.waitFor(() => {
          expect(harness.observer.getCurrentResult().isSuccess).toBe(true)
        })
        const recoveredMarkup = harness.render()
        expect(recoveredMarkup).toContain('new.example.com')
        expect(recoveredMarkup).not.toContain('old.example.com')
        expect(recoveredMarkup).not.toContain('操作详情加载失败。')
      } finally {
        harness.cleanup()
      }
    },
  )
})

describe('OperationLogDetailSheet time zone updates with unchanged detail data', () => {
  it('updates open header and time row when system time zone changes without refetching detail', async () => {
    apiMocks.getOperationLog.mockResolvedValueOnce(makeDetail('example.com'))
    const harness = createQueryHarness()
    try {
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().data?.object_name).toBe('example.com')
      })
      const shanghai = harness.render(true, SHANGHAI)
      expect(shanghai.match(/2026-12-25 20:00:00/g)).toHaveLength(2)
      expect(shanghai).toContain('时区 UTC+08:00')
      expect(shanghai).toContain('UTC 2026-12-25 12:00:00')

      const newYork = harness.render(true, NEW_YORK)
      expect(newYork).not.toContain('2026-12-25 20:00:00')
      expect(newYork.match(/2026-12-25 07:00:00/g)).toHaveLength(2)
      expect(newYork).toContain('时区 UTC-05:00')
      expect(newYork).toContain('UTC 2026-12-25 12:00:00')
      expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(1)

      const missing = harness.render(true, null)
      expect(missing).toContain('时区 —')
      expect(missing).toContain('UTC 2026-12-25 12:00:00')
      expect(missing).not.toContain('2026-12-25 07:00:00')
      expect(apiMocks.getOperationLog).toHaveBeenCalledTimes(1)
    } finally {
      harness.cleanup()
    }
  })
})
