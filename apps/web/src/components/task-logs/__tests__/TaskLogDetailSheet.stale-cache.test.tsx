import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { TaskLogDetailDto, TaskLogSummaryDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { ApiError, taskLogDetailQueryKey } from '@/api'
import { TaskLogDetailSheet } from '../TaskLogDetailSheet'
import { shouldRetryTaskLogDetail } from '../task-log-query'
import {
  deferred,
  makeTaskLogDetail,
  makeTaskLogSummary,
  makeTaskLogSummaryFields,
} from './fixtures'

const apiMocks = vi.hoisted(() => ({
  getTaskLog: vi.fn<(id: number) => Promise<TaskLogDetailDto>>(),
}))

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    getTaskLog: (id: number) => apiMocks.getTaskLog(id),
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

type RetryDelay = number | ((failureCount: number, error: unknown) => number)

interface QueryHarnessOptions {
  summary?: TaskLogSummaryDto
  retryDelay?: RetryDelay
}

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }
const NEW_YORK: EffectiveTimeZone = { kind: 'iana', name: 'America/New_York' }

function createQueryHarness(options: QueryHarnessOptions = {}) {
  const activeSummary = options.summary ?? makeTaskLogSummary()
  const retryDelay = options.retryDelay ?? 0
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay, gcTime: Infinity } },
  })
  const queryOptions = (enabled: boolean) => ({
    queryKey: taskLogDetailQueryKey(activeSummary.id),
    queryFn: () => apiMocks.getTaskLog(activeSummary.id),
    retry: shouldRetryTaskLogDetail,
    retryDelay,
    enabled,
  })
  const observer = new QueryObserver<TaskLogDetailDto>(client, queryOptions(true))
  const unsubscribe = observer.subscribe(() => {})
  const setOpen = (open: boolean) => {
    observer.setOptions(queryOptions(open))
  }
  const render = (open = true, timeZone: EffectiveTimeZone | null = SHANGHAI) => {
    const log = open ? activeSummary : null
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TaskLogDetailSheet
          log={log}
          timeZone={timeZone}
          onRefresh={vi.fn()}
          onOpenChange={vi.fn()}
          onCloseAutoFocus={vi.fn()}
        />
      </QueryClientProvider>,
    )
  }
  const cleanup = () => {
    unsubscribe()
    client.clear()
  }
  return {
    client,
    observer,
    render,
    close: () => setOpen(false),
    reopen: () => setOpen(true),
    cleanup,
  }
}

beforeEach(() => {
  apiMocks.getTaskLog.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('TaskLogDetailSheet stale cache handling with a real QueryClient', () => {
  it('hides cached detail on reopen, handles 404 as unavailable and never shows stale steps', async () => {
    apiMocks.getTaskLog.mockResolvedValueOnce(
      makeTaskLogDetail({ summary: makeTaskLogSummaryFields({ domain_count: 9 }) }),
    )
    const harness = createQueryHarness()
    try {
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().data?.summary?.domain_count).toBe(9)
      })
      expect(harness.render()).toContain('到期域名 9 个')

      harness.close()
      const pending = deferred<TaskLogDetailDto>()
      apiMocks.getTaskLog.mockReturnValueOnce(pending.promise)
      harness.reopen()
      await vi.waitFor(() => {
        expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(2)
      })
      const pendingMarkup = harness.render()
      expect(pendingMarkup).toContain('加载中…')
      expect(pendingMarkup).not.toContain('到期域名 9 个')
      expect(pendingMarkup).not.toContain('到期扫描')

      pending.reject(new ApiError(404, 'not_found'))
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().isError).toBe(true)
      })
      const expiredMarkup = harness.render()
      expect(expiredMarkup).toContain('任务日志不存在或已过期')
      expect(expiredMarkup).not.toContain('到期域名 9 个')
      expect(expiredMarkup).not.toContain('重试')
      expect(expiredMarkup).not.toContain('not_found')

      harness.close()
      const revalidating = deferred<TaskLogDetailDto>()
      apiMocks.getTaskLog.mockReturnValueOnce(revalidating.promise)
      harness.reopen()
      await vi.waitFor(() => {
        expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(3)
      })
      const revalidatingMarkup = harness.render()
      expect(revalidatingMarkup).not.toContain('到期域名 9 个')
      expect(revalidatingMarkup).not.toContain('重试')
      revalidating.reject(new ApiError(404, 'not_found'))
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().isFetching).toBe(false)
      })
      expect(harness.render()).not.toContain('到期域名 9 个')
    } finally {
      harness.cleanup()
    }
  })

  it('shows retryable failure instead of cached detail after retries are exhausted and recovers on refetch', async () => {
    apiMocks.getTaskLog.mockResolvedValueOnce(
      makeTaskLogDetail({ summary: makeTaskLogSummaryFields({ domain_count: 7 }) }),
    )
    const harness = createQueryHarness()
    try {
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().data?.summary?.domain_count).toBe(7)
      })
      expect(harness.render()).toContain('到期域名 7 个')

      harness.close()
      apiMocks.getTaskLog.mockRejectedValue(new ApiError(500, 'internal_error'))
      harness.reopen()
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().isError).toBe(true)
      })
      expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(5)
      const failedMarkup = harness.render()
      expect(failedMarkup).toContain('任务详情加载失败。')
      expect(failedMarkup).toContain('请检查网络后重试。')
      expect(failedMarkup).not.toContain('到期域名 7 个')
      expect(failedMarkup).not.toContain('任务日志不存在或已过期')

      const retryDeferred = deferred<TaskLogDetailDto>()
      apiMocks.getTaskLog.mockReturnValueOnce(retryDeferred.promise)
      const retryPromise = harness.observer.refetch({ cancelRefetch: false })
      await vi.waitFor(() => {
        expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(6)
      })
      expect(harness.render()).toContain('任务详情加载失败。')
      expect(harness.render()).not.toContain('到期域名 7 个')

      retryDeferred.resolve(
        makeTaskLogDetail({ summary: makeTaskLogSummaryFields({ domain_count: 3 }) }),
      )
      await retryPromise
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().isSuccess).toBe(true)
      })
      const recoveredMarkup = harness.render()
      expect(recoveredMarkup).toContain('到期域名 3 个')
      expect(recoveredMarkup).not.toContain('到期域名 7 个')
      expect(recoveredMarkup).not.toContain('任务详情加载失败。')
    } finally {
      harness.cleanup()
    }
  })

  it('shows refreshed in-progress detail turning into its final result when cache updates', async () => {
    const running = makeTaskLogDetail({
      result: 'running',
      summary: null,
      finished_at: null,
      duration_ms: null,
      steps: null,
    })
    apiMocks.getTaskLog.mockResolvedValueOnce(running)
    const harness = createQueryHarness({
      summary: makeTaskLogSummary({
        result: 'running',
        summary: null,
        finished_at: null,
        duration_ms: null,
      }),
    })
    try {
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().data?.result).toBe('running')
      })
      const runningMarkup = harness.render()
      expect(runningMarkup).toContain('执行中')
      expect(runningMarkup).toContain('任务仍在执行，尚未记录最终结果。')
      expect(runningMarkup).toContain('未记录步骤明细。')
      expect(runningMarkup).not.toContain('到期扫描')

      const final = makeTaskLogDetail({
        result: 'success',
        summary: makeTaskLogSummaryFields({ domain_count: 4, inserted: 4, sent: 4 }),
        finished_at: '2026-12-25T12:00:05.000Z',
        duration_ms: 5000,
        steps: [
          {
            name: 'expiry_scan',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { domain_count: 4, inserted: 4 },
          },
          {
            name: 'release_stuck',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 0 },
          },
          {
            name: 'dispatch',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { sent: 4, failed: 0, retried: 0, expired: 0, skipped: 0, processing_errors: 0 },
          },
        ],
      })
      apiMocks.getTaskLog.mockResolvedValueOnce(final)
      await harness.observer.refetch({ cancelRefetch: false })
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().data?.result).toBe('success')
      })
      const finalMarkup = harness.render()
      expect(finalMarkup).toContain('成功')
      expect(finalMarkup).toContain('5 秒')
      expect(finalMarkup).toContain('到期域名 4 个')
      expect(finalMarkup).toContain('到期扫描')
      expect(finalMarkup).not.toContain('执行中')
      expect(finalMarkup).not.toContain('任务仍在执行，尚未记录最终结果。')
      expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(2)
    } finally {
      harness.cleanup()
    }
  })

  it('updates displayed times on time zone change with unchanged detail data and keeps raw target date', async () => {
    apiMocks.getTaskLog.mockResolvedValueOnce(
      makeTaskLogDetail({
        id: 601,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'node',
        steps: null,
        channels: [{ channel_id: 9, type: 'webhook', status: 'sent', error_code: null }],
      }),
    )
    const harness = createQueryHarness({
      summary: makeTaskLogSummary({
        id: 601,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'node',
      }),
    })
    try {
      await vi.waitFor(() => {
        expect(harness.observer.getCurrentResult().data?.id).toBe(601)
      })
      const shanghai = harness.render(true, SHANGHAI)
      expect(shanghai).toContain('2026-12-25 20:00:00')
      expect(shanghai).toContain('时区 UTC+08:00')
      expect(shanghai).toContain('UTC 2026-12-25 12:00:00')
      expect(shanghai).toContain('2026-12-25')

      const newYork = harness.render(true, NEW_YORK)
      expect(newYork).not.toContain('2026-12-25 20:00:00')
      expect(newYork).toContain('2026-12-25 07:00:00')
      expect(newYork).toContain('时区 UTC-05:00')
      expect(newYork).toContain('2026-12-25')

      const missing = harness.render(true, null)
      expect(missing).toContain('时区 —')
      expect(missing).toContain('UTC 2026-12-25 12:00:00')
      expect(missing).not.toContain('2026-12-25 07:00:00')
      expect(missing).toContain('2026-12-25')
      expect(apiMocks.getTaskLog).toHaveBeenCalledTimes(1)
    } finally {
      harness.cleanup()
    }
  })
})
