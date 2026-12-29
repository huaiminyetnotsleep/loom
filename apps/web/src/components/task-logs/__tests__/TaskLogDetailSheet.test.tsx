import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { TaskLogDetailDto, TaskLogSummaryDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { ApiError } from '@/api'
import { TaskLogDetailSheet } from '../TaskLogDetailSheet'
import {
  makeNotificationTickSteps,
  makeTaskLogDetail,
  makeTaskLogSummary,
  makeTaskLogSummaryFields,
} from './fixtures'

const mocks = vi.hoisted(() => ({
  query: {
    data: undefined as TaskLogDetailDto | undefined,
    error: undefined as unknown,
    isError: false,
    isPending: false,
    isFetching: false,
    isSuccess: false,
    refetch: vi.fn(),
  },
  detailCalls: [] as { id: number; enabled: boolean; refreshToken: number }[],
  retryCalls: [] as { query: unknown; scope: unknown }[],
  retryState: {
    showError: false,
    retrying: false,
    retry: vi.fn(),
  },
  errorProps: undefined as
    | {
        title: string
        description?: string
        onRetry?: () => void
        retrying?: boolean
        className?: string
      }
    | undefined,
}))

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

vi.mock('../use-task-log-detail', () => ({
  useTaskLogDetail: (id: number, enabled: boolean, refreshToken: number) => {
    mocks.detailCalls.push({ id, enabled, refreshToken })
    return mocks.query
  },
}))

vi.mock('@/components/shared/use-query-retry', () => ({
  useQueryRetry: (query: unknown, scope: unknown) => {
    mocks.retryCalls.push({ query, scope })
    return mocks.retryState
  },
}))

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: {
    title: string
    description?: string
    onRetry?: () => void
    retrying?: boolean
    className?: string
  }) => {
    mocks.errorProps = props
    return (
      <div data-stub="query-error-state" className={props.className}>
        <span role="alert">{props.title}</span>
        <span>{props.description}</span>
        <button type="button" onClick={props.onRetry}>
          重试
        </button>
      </div>
    )
  },
}))

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }
const NEW_YORK: EffectiveTimeZone = { kind: 'iana', name: 'America/New_York' }

function renderSheet(
  log: TaskLogSummaryDto | null = makeTaskLogSummary(),
  timeZone: EffectiveTimeZone | null = SHANGHAI,
  refreshToken = 0,
  options: { refreshing?: boolean; onRefresh?: () => void } = {},
) {
  return renderToStaticMarkup(
    <TaskLogDetailSheet
      log={log}
      timeZone={timeZone}
      refreshToken={refreshToken}
      refreshing={options.refreshing}
      onRefresh={options.onRefresh ?? vi.fn()}
      onOpenChange={vi.fn()}
      onCloseAutoFocus={vi.fn()}
    />,
  )
}

function showDetail(overrides: Partial<TaskLogDetailDto> = {}) {
  mocks.query.data = makeTaskLogDetail(overrides)
  mocks.query.isError = false
  mocks.query.isSuccess = true
}

function manualDetail(overrides: Partial<TaskLogDetailDto> = {}): TaskLogDetailDto {
  return makeTaskLogDetail({
    id: 601,
    task_type: 'manual_domain_expiry_reminder',
    trigger_source: 'manual',
    runtime: 'node',
    result: 'partial',
    summary: makeTaskLogSummaryFields({ domain_count: 2, sent: 1, failed: 1 }),
    steps: null,
    channels: [
      { channel_id: 9, type: 'webhook', status: 'sent', error_code: null },
      { channel_id: 10, type: 'telegram', status: 'failed', error_code: 'timeout' },
    ],
    ...overrides,
  })
}

beforeEach(() => {
  mocks.query = {
    data: undefined,
    error: undefined,
    isError: false,
    isPending: false,
    isFetching: false,
    isSuccess: false,
    refetch: vi.fn(),
  }
  mocks.detailCalls = []
  mocks.retryCalls = []
  mocks.retryState = { showError: false, retrying: false, retry: vi.fn() }
  mocks.errorProps = undefined
})

describe('TaskLogDetailSheet visibility and loading', () => {
  it('renders nothing and does not query when closed from the start', () => {
    const markup = renderSheet(null)
    expect(markup).toBe('')
    expect(mocks.detailCalls).toEqual([])
  })

  it('requests detail by summary id and passes refreshToken while showing header and skeleton', () => {
    const summary = makeTaskLogSummary()
    const markup = renderSheet(summary, SHANGHAI, 3)

    expect(mocks.detailCalls).toEqual([{ id: summary.id, enabled: true, refreshToken: 3 }])
    expect(mocks.retryCalls[0]?.scope).toBe(summary.id)
    expect(markup).toContain('通知任务')
    expect(markup).toContain('成功')
    expect(markup).toContain('2026-12-25 20:00:00')
    expect(markup).toContain('role="status" aria-busy="true"')
    expect(markup).toContain('sr-only">加载中…</p>')
    expect(markup).not.toContain('任务详情加载失败。')
    expect(markup).not.toContain('暂无备注')
  })

  it('ignores stale detail data with a mismatched id', () => {
    mocks.query.data = makeTaskLogDetail({ id: 999 })
    mocks.query.isSuccess = true
    const markup = renderSheet(makeTaskLogSummary({ id: 501 }))
    expect(markup).toContain('加载中…')
    expect(markup).not.toContain('过期')
  })
})

describe('TaskLogDetailSheet automatic task content', () => {
  it('shows runtime, trigger, planned/actual times, duration, result and real steps/stats', () => {
    showDetail()
    const markup = renderSheet()

    expect(markup).toContain('通知任务')
    expect(markup).toContain('Worker')
    expect(markup).toContain('定时')
    expect(markup).toContain('成功')
    expect(markup).toContain('计划时间')
    expect(markup).toContain('实际开始')
    expect(markup).toContain('实际结束')
    expect(markup).toContain('2026-12-25 20:00:00')
    expect(markup).toContain('2026-12-25 20:00:02')
    expect(markup).toContain('时区 UTC+08:00')
    expect(markup).toContain('UTC 2026-12-25 12:00:00')
    expect(markup).toContain('2.5 秒')
    expect(markup).toContain('2026-12-25')
    expect(markup).toContain('不随显示时区换算')
    expect(markup).toContain(
      '目标日期 2026-12-25，到期域名 3 个，生成提醒 2 条，发送成功 2 条，发送失败 0 条',
    )

    expect(markup).toContain('执行步骤')
    for (const step of ['到期扫描', '卡住恢复', '通知派发']) {
      expect(markup).toContain(step)
    }
    expect(markup).toContain('到期域名')
    expect(markup).toContain('3 个')
    expect(markup).toContain('生成提醒')
    expect(markup).toContain('2 条')
    expect(markup).toContain('释放卡住记录')
    expect(markup).toContain('尝试耗尽转失败')
    expect(markup).toContain('发送成功')
    expect(markup).toContain('处理异常')
    expect(markup).toContain('已生成提醒记录，不代表消息已送达。')
    expect(markup).toContain(
      '任务日志仅记录调度与执行过程，不是消息送达凭证；已生成提醒不等于已送达。',
    )
    expect(markup).not.toContain('渠道发送结果')

    for (const raw of [
      'notification_tick',
      'expiry_scan',
      'release_stuck',
      'dispatch',
      'worker',
      'schedule',
    ]) {
      expect(markup).not.toContain(raw)
    }
  })

  it('distinguishes running and unknown from failure and marks late final settlement', () => {
    showDetail({
      result: 'running',
      summary: null,
      finished_at: null,
      duration_ms: null,
      steps: null,
    })
    const running = renderSheet(makeTaskLogSummary({ result: 'running', summary: null }))
    expect(running).toContain('执行中')
    expect(running).toContain('任务仍在执行，尚未记录最终结果。')
    expect(running).toContain('未记录步骤明细。')
    expect(running).not.toContain('执行失败')
    expect(running).not.toContain('任务详情加载失败。')

    showDetail({
      result: 'unknown',
      summary: null,
      finished_at: null,
      duration_ms: null,
      steps: null,
    })
    const unknown = renderSheet(makeTaskLogSummary({ result: 'unknown', summary: null }))
    expect(unknown).toContain('结果未知')
    expect(unknown).toContain('不代表任务失败')
    expect(unknown).not.toContain('执行失败')

    showDetail({
      result: 'success',
      duration_ms: 4_000_000,
      finished_at: '2026-12-25T13:06:40.000Z',
    })
    const late = renderSheet()
    expect(late).toContain('任务耗时超过 1 小时，展示的是迟到的最终结算结果。')
    expect(late).toContain('成功')
  })

  it('shows sanitized error and skip reasons, failed steps, and cleanup unconfirmed completion', () => {
    const cleanupDetail = makeTaskLogDetail({
      id: 701,
      task_type: 'cleanup',
      result: 'failed',
      error_code: 'storage_error',
      summary: makeTaskLogSummaryFields({ deleted: 10, batches: 1, complete: false }),
      steps: [
        {
          name: 'operation_log_cleanup',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { deleted: 10, batches: 1, complete: false },
        },
        {
          name: 'task_log_cleanup',
          result: 'failed',
          error_code: 'storage_error',
          reason_code: null,
          stats: null,
        },
        {
          name: 'notification_record_cleanup',
          result: 'skipped',
          error_code: null,
          reason_code: 'disabled',
          stats: {},
        },
      ],
    })
    mocks.query.data = cleanupDetail
    mocks.query.isSuccess = true
    const markup = renderSheet(
      makeTaskLogSummary({
        id: 701,
        task_type: 'cleanup',
        result: 'failed',
        error_code: 'storage_error',
      }),
    )

    expect(markup).toContain('数据清理')
    expect(markup).toContain('失败')
    expect(markup).toContain('错误原因：存储服务异常')
    expect(markup).toContain('尚未确认清完')
    expect(markup).toContain('尚未确认清完不代表任务失败，可能仍有剩余记录或中途异常。')
    expect(markup).toContain('跳过原因：通知功能已关闭')
    expect(markup).toContain('未记录统计')
    expect(markup).toContain('删除 10 条，执行 1 批，尚未确认清完，执行失败：存储服务异常')
    expect(markup).toContain('通知记录清理')
    expect(markup).not.toContain('storage_error')
    expect(markup).not.toContain('operation_log_cleanup')
  })

  it('handles legacy missing fields: empty cleanup stats show placeholders and null step stats say not recorded', () => {
    const cleanup = makeTaskLogDetail({
      id: 702,
      task_type: 'cleanup',
      result: 'success',
      summary: makeTaskLogSummaryFields({ deleted: 0, batches: 0, complete: null }),
      steps: [
        {
          name: 'operation_log_cleanup',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { deleted: 0, batches: 0 },
        },
        {
          name: 'task_log_cleanup',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: null,
        },
      ],
    })
    mocks.query.data = cleanup
    mocks.query.isSuccess = true
    const markup = renderSheet(makeTaskLogSummary({ id: 702, task_type: 'cleanup' }))

    expect(markup).toContain('删除 0 条，执行 0 批')
    expect(markup).toContain('0 条')
    expect(markup).toContain('清完状态')
    expect(markup).toContain('未记录统计')
    expect(markup).toContain('—')
    expect(markup).not.toContain('尚未确认清完')
    expect(markup).not.toContain('执行失败')
  })

  it('falls back for missing legacy summary and missing step error code', () => {
    showDetail({
      result: 'failed',
      error_code: 'network',
      summary: null,
      steps: [
        {
          name: 'dispatch',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { sent: 0, failed: 2, processing_errors: 0 },
        },
      ],
    })
    const markup = renderSheet(
      makeTaskLogSummary({ result: 'failed', error_code: 'network', summary: null }),
    )
    expect(markup).toContain('失败')
    expect(markup).toContain('错误原因')
    expect(markup).toContain('网络异常')
    expect(markup).toContain('执行失败：网络异常')
    expect(markup).toContain('0 条')
    expect(markup).toContain('2 条')
    expect(markup).toContain('—')
    expect(markup).not.toContain('network')
  })
})

describe('TaskLogDetailSheet manual task content', () => {
  it('shows raw target date, hit count and per-channel sanitized results without steps', () => {
    mocks.query.data = manualDetail()
    mocks.query.isSuccess = true
    const markup = renderSheet(
      makeTaskLogSummary({
        id: 601,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'node',
        result: 'partial',
      }),
      NEW_YORK,
    )

    expect(markup).toContain('域名到期提醒')
    expect(markup).toContain('Node')
    expect(markup).toContain('手动')
    expect(markup).toContain('部分失败或未完成')
    expect(markup).toContain('2026-12-25')
    expect(markup).not.toContain('2026-12-24')
    expect(markup).toContain('命中域名 2 个')
    expect(markup).toContain('渠道发送结果')
    expect(markup).toContain('Webhook')
    expect(markup).toContain('#9')
    expect(markup).toContain('已发送')
    expect(markup).toContain('Telegram')
    expect(markup).toContain('#10')
    expect(markup).toContain('发送失败')
    expect(markup).toContain('错误原因：发送请求超时')
    expect(markup).toContain('仅显示渠道类型与编号；已发送不代表消息已送达。')
    expect(markup).toContain('不是消息送达凭证')
    expect(markup).not.toContain('执行步骤')
    expect(markup).not.toContain('webhook')
    expect(markup).not.toContain('timeout')
    expect(markup).not.toContain('webhook')
  })

  it('shows explicit empty channel and skip states for manual records without channels', () => {
    mocks.query.data = manualDetail({
      id: 602,
      task_type: 'manual_notification_test',
      result: 'skipped',
      error_code: null,
      summary: makeTaskLogSummaryFields({
        reason_code: 'disabled',
        target_local_date: null,
        domain_count: null,
        sent: null,
        failed: null,
      }),
      channels: null,
    })
    mocks.query.isSuccess = true
    const markup = renderSheet(
      makeTaskLogSummary({
        id: 602,
        task_type: 'manual_notification_test',
        trigger_source: 'manual',
        result: 'skipped',
      }),
    )

    expect(markup).toContain('测试通知')
    expect(markup).toContain('跳过原因')
    expect(markup).toContain('通知功能已关闭')
    expect(markup).toContain('已跳过：通知功能已关闭')
    expect(markup).toContain('未记录渠道明细。')
    expect(markup).not.toContain('可能任务仍在执行或尚未进入发送阶段')
    expect(markup).not.toContain('目标日期')
    expect(markup).not.toContain('执行步骤')
  })

  it('uses neutral explanation wording for no_work/no_due_domains and only calls skipped 跳过原因', () => {
    mocks.query.data = manualDetail({
      id: 603,
      task_type: 'manual_domain_expiry_reminder',
      result: 'no_work',
      error_code: null,
      summary: makeTaskLogSummaryFields({
        reason_code: 'no_due_domains',
        target_local_date: '2026-12-25',
        domain_count: 0,
        sent: null,
        failed: null,
      }),
      channels: null,
    })
    mocks.query.isSuccess = true
    const markup = renderSheet(
      makeTaskLogSummary({
        id: 603,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'node',
        result: 'no_work',
      }),
    )
    expect(markup).toContain('无待办')
    expect(markup).toContain('说明')
    expect(markup).toContain('没有到期的域名')
    expect(markup).toContain('未记录渠道明细。')
    expect(markup).not.toContain('跳过原因')
    expect(markup).not.toContain('已跳过')
    expect(markup).not.toContain('可能任务仍在执行')
    expect(markup).not.toContain('尚未进入发送阶段')
  })

  it('separates pending and terminal wording when manual channels are null', () => {
    for (const result of ['running', 'unknown'] as const) {
      mocks.query.data = manualDetail({
        id: 604,
        task_type: 'manual_notification_test',
        result,
        summary:
          result === 'running'
            ? null
            : makeTaskLogSummaryFields({
                target_local_date: null,
                domain_count: null,
                sent: null,
                failed: null,
              }),
        channels: null,
        finished_at: null,
        duration_ms: null,
      })
      mocks.query.isSuccess = true
      const pendingMarkup = renderSheet(
        makeTaskLogSummary({
          id: 604,
          task_type: 'manual_notification_test',
          trigger_source: 'manual',
          runtime: 'node',
          result,
        }),
      )
      expect(pendingMarkup).toContain('未记录渠道明细，可能任务仍在执行或尚未进入发送阶段。')
    }

    for (const result of ['success', 'no_work', 'skipped', 'failed', 'partial'] as const) {
      mocks.query.data = manualDetail({
        id: 605,
        task_type: 'manual_notification_test',
        result,
        error_code: result === 'failed' ? 'timeout' : null,
        summary: makeTaskLogSummaryFields({
          target_local_date: null,
          domain_count: null,
          reason_code: result === 'skipped' ? 'disabled' : null,
          sent: null,
          failed: null,
        }),
        channels: null,
      })
      mocks.query.isSuccess = true
      const terminalMarkup = renderSheet(
        makeTaskLogSummary({
          id: 605,
          task_type: 'manual_notification_test',
          trigger_source: 'manual',
          runtime: 'node',
          result,
          error_code: result === 'failed' ? 'timeout' : null,
        }),
      )
      expect(terminalMarkup).toContain('未记录渠道明细。')
      expect(terminalMarkup).not.toContain('可能任务仍在执行')
      expect(terminalMarkup).not.toContain('尚未进入发送阶段')
    }
  })

  it('aligns disabled manual expiry reminder with a null target date and terminal wording', () => {
    mocks.query.data = manualDetail({
      id: 606,
      task_type: 'manual_domain_expiry_reminder',
      result: 'skipped',
      error_code: null,
      summary: makeTaskLogSummaryFields({
        reason_code: 'disabled',
        target_local_date: null,
        domain_count: null,
        sent: null,
        failed: null,
      }),
      channels: null,
    })
    mocks.query.isSuccess = true
    const markup = renderSheet(
      makeTaskLogSummary({
        id: 606,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'node',
        result: 'skipped',
      }),
    )
    expect(markup).toContain('跳过原因')
    expect(markup).toContain('通知功能已关闭')
    expect(markup).toContain('已跳过：通知功能已关闭')
    expect(markup).toContain('目标日期')
    const targetDateRow = markup.slice(markup.indexOf('目标日期'), markup.indexOf('执行摘要'))
    expect(targetDateRow).toContain('—')
    expect(targetDateRow).not.toContain('2026-12-25')
    expect(markup).toContain('未记录渠道明细。')
    expect(markup).not.toContain('可能任务仍在执行')
  })

  it('uses neutral step wording for no_work step reasons and keeps 跳过原因 for skipped steps', () => {
    mocks.query.data = makeTaskLogDetail({
      id: 607,
      result: 'partial',
      steps: [
        {
          name: 'expiry_scan',
          result: 'no_work',
          error_code: null,
          reason_code: 'no_due_domains',
          stats: { domain_count: 0, inserted: 0 },
        },
        {
          name: 'dispatch',
          result: 'skipped',
          error_code: null,
          reason_code: 'disabled',
          stats: null,
        },
      ],
    })
    mocks.query.isSuccess = true
    const markup = renderSheet(makeTaskLogSummary({ id: 607, result: 'partial' }))
    expect(markup).toContain('说明：没有到期的域名')
    expect(markup).toContain('跳过原因：通知功能已关闭')
    expect(markup).not.toContain('跳过原因：没有到期的域名')
  })

  it('shows a missing error fallback for failed channel without leaking null', () => {
    mocks.query.data = manualDetail({
      channels: [{ channel_id: 3, type: 'feishu', status: 'failed', error_code: null }],
    })
    mocks.query.isSuccess = true
    const markup = renderSheet(
      makeTaskLogSummary({
        id: 601,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        result: 'failed',
      }),
    )
    expect(markup).toContain('飞书')
    expect(markup).toContain('#3')
    expect(markup).toContain('错误原因：未记录错误原因')
  })
})

describe('TaskLogDetailSheet errors, unavailable and time zone updates', () => {
  it.each([
    ['404 not found', new ApiError(404, 'not_found')],
    ['invalid id', new ApiError(400, 'invalid_id')],
  ])('shows friendly unavailable notice without retry for $label', (_label, error) => {
    mocks.detailCalls = []
    mocks.errorProps = undefined
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.query.data = undefined
    mocks.retryState = { showError: true, retrying: false, retry: vi.fn() }
    mocks.query.error = error
    const markup = renderSheet()

    expect(markup).toContain('任务日志不存在或已过期')
    expect(markup).toContain('该任务日志可能已超过 30 天保留期，无法再查看。')
    expect(markup).not.toContain('任务详情加载失败。')
    expect(markup).not.toContain('重试')
    expect(markup).not.toContain('not_found')
    expect(mocks.retryCalls[0]?.scope).toBe(501)
  })

  it('keeps skeleton during automatic retry and shows retryable error only once retries are exhausted', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.query.error = new ApiError(500, 'internal_error')
    mocks.retryState = { showError: false, retrying: true, retry: vi.fn() }
    expect(renderSheet()).toContain('加载中…')
    expect(mocks.errorProps).toBeUndefined()

    mocks.retryState = { showError: true, retrying: false, retry: vi.fn() }
    const markup = renderSheet()
    expect(markup).toContain('任务详情加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(markup).toContain('重试')
    expect(markup).not.toContain('任务日志不存在或已过期')
    expect(markup).not.toContain('internal_error')
    expect(mocks.errorProps?.onRetry).toBe(mocks.retryState.retry)
  })

  it('updates displayed times when system time zone changes without changing raw target date', () => {
    mocks.query.data = manualDetail()
    mocks.query.isSuccess = true
    const shanghai = renderSheet(
      makeTaskLogSummary({
        id: 601,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'node',
      }),
      SHANGHAI,
    )
    expect(shanghai).toContain('2026-12-25 20:00:00')
    expect(shanghai).toContain('时区 UTC+08:00')
    expect(shanghai).toContain('2026-12-25')

    const newYork = renderSheet(
      makeTaskLogSummary({
        id: 601,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'node',
      }),
      NEW_YORK,
    )
    expect(newYork).toContain('2026-12-25 07:00:00')
    expect(newYork).toContain('时区 UTC-05:00')
    expect(newYork).not.toContain('2026-12-25 20:00:00')
    expect(newYork).toContain('2026-12-25')

    const missingZone = renderSheet(
      makeTaskLogSummary({
        id: 601,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'node',
      }),
      null,
    )
    expect(missingZone).toContain('时区 —')
    expect(missingZone).toContain('UTC 2026-12-25 12:00:00')
    expect(missingZone).not.toContain('2026-12-25 07:00:00')
    expect(missingZone).toContain('2026-12-25')
  })
})

describe('TaskLogDetailSheet step list helper', () => {
  it('uses the fixture steps unchanged', () => {
    expect(makeNotificationTickSteps().map((step) => step.name)).toEqual([
      'expiry_scan',
      'release_stuck',
      'dispatch',
    ])
  })
})
