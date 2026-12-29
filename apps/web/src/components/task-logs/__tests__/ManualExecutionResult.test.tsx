import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskLogDetailDto } from '@loom/contracts/task-logs'
import { ManualExecutionResult } from '../ManualExecutionResult'
import type { ManualExecutionRecord } from '../manual-execution-controller'
import { makeManualTestDetail, makeTaskLogSummaryFields } from './fixtures'

const mocks = vi.hoisted(() => ({
  buttons: new Map<string, Record<string, unknown>>(),
}))

function childText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(childText).join('')
  if (typeof value === 'object' && value !== null && 'props' in value) {
    return childText((value as { props?: unknown }).props)
  }
  return ''
}

function captureProps(props: unknown) {
  if (typeof props !== 'object' || props === null) return
  const record = props as Record<string, unknown>
  if (typeof record.onClick === 'function') {
    const text = childText(record.children).trim()
    if (
      text === '查询执行结果' ||
      text === '再次查询执行结果' ||
      text === '正在查询执行结果…' ||
      text === '查看本次详情' ||
      text === '发起新任务'
    ) {
      mocks.buttons.set(text, record)
    }
  }
}

vi.mock('react/jsx-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-runtime')>()
  return {
    ...actual,
    jsx: (...args: Parameters<typeof actual.jsx>) => {
      captureProps(args[1])
      return actual.jsx(...args)
    },
    jsxs: (...args: Parameters<typeof actual.jsxs>) => {
      captureProps(args[1])
      return actual.jsxs(...args)
    },
  }
})

vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-dev-runtime')>()
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      captureProps(args[1])
      return actual.jsxDEV(...args)
    },
  }
})

function makeDetail(overrides: Partial<TaskLogDetailDto> = {}): TaskLogDetailDto {
  return makeManualTestDetail(
    [
      { channel_id: 1, type: 'webhook', status: 'sent', error_code: null },
      { channel_id: 4, type: 'telegram', status: 'sent', error_code: null },
    ],
    { id: 880, ...overrides },
  )
}

function makeRecord(overrides: Partial<ManualExecutionRecord> = {}): ManualExecutionRecord {
  return {
    requestId: 'manual-0123456789abcdef0123456789abcdef',
    taskType: 'manual_notification_test',
    channelIds: [1, 4],
    phase: 'detail',
    uncertainReason: null,
    errorCode: null,
    errorMessage: null,
    lookupAvailable: false,
    detail: makeDetail(),
    replayed: false,
    lookup: { status: 'idle', errorCode: null, errorMessage: null },
    ...overrides,
  }
}

function renderResult(
  record: ManualExecutionRecord,
  callbacks: {
    onLookup?: () => void
    onViewDetail?: (detail: TaskLogDetailDto) => void
    onNewTask?: () => void
  } = {},
) {
  mocks.buttons = new Map()
  const markup = renderToStaticMarkup(
    <ManualExecutionResult
      record={record}
      onLookup={callbacks.onLookup ?? vi.fn()}
      onViewDetail={callbacks.onViewDetail ?? vi.fn()}
      onNewTask={callbacks.onNewTask ?? vi.fn()}
    />,
  )
  return markup
}

function clickButton(label: string) {
  const props = mocks.buttons.get(label)
  expect(props).toBeDefined()
  const onClick = props?.onClick
  expect(typeof onClick).toBe('function')
  ;(onClick as () => void)()
}

beforeEach(() => {
  mocks.buttons = new Map()
})

describe('ManualExecutionResult executing and detail phases', () => {
  it('shows executing state with no buttons and no false completion claims', () => {
    const markup = renderResult(makeRecord({ phase: 'executing', detail: null }))
    expect(markup).toContain('执行中')
    expect(markup).toContain('正在发送，等待服务端结果…')
    expect(markup).toContain('完成前请保持弹窗打开，不要重复发起发送')
    expect(markup).toContain('共选择 2 个渠道')
    expect(markup).not.toContain('发送成功')
    expect(markup).not.toContain('发送失败')
    expect(markup).not.toContain('查询执行结果')
    expect(markup).not.toContain('发起新任务')
    expect(mocks.buttons.size).toBe(0)
  })

  it('shows success detail with per-channel results, counts, accepted-not-delivered note and callbacks', () => {
    const detail = makeDetail()
    const onViewDetail = vi.fn()
    const onNewTask = vi.fn()
    const markup = renderResult(makeRecord({ detail }), { onViewDetail, onNewTask })

    expect(markup).toContain('发送成功')
    expect(markup).toContain('已受理各渠道发送请求；已受理不等于消息已送达。')
    expect(markup).toContain('共 2 个渠道，已发送 2 个，失败 0 个')
    expect(markup).toContain('渠道发送结果')
    expect(markup).toContain('#1')
    expect(markup).toContain('#4')
    expect(markup).toContain('已发送')
    expect(markup).toContain('已发送不代表消息已送达')
    expect(markup).toContain('查询执行结果只读，不会重新发送')
    expect(markup).not.toContain('错误原因')
    expect(Array.from(mocks.buttons.keys()).sort()).toEqual(['发起新任务', '查看本次详情'])

    clickButton('查看本次详情')
    expect(onViewDetail).toHaveBeenCalledWith(detail)
    clickButton('发起新任务')
    expect(onNewTask).toHaveBeenCalledTimes(1)
  })

  it('shows partial failure with per-channel safe errors and no resend action', () => {
    const detail = makeDetail({
      result: 'partial',
      summary: makeTaskLogSummaryFields({ sent: 1, failed: 1 }),
      channels: [
        { channel_id: 1, type: 'webhook', status: 'sent', error_code: null },
        { channel_id: 4, type: 'telegram', status: 'failed', error_code: 'timeout' },
      ],
    })
    const markup = renderResult(makeRecord({ detail }))
    expect(markup).toContain('部分失败或未完成')
    expect(markup).toContain('共 2 个渠道，已发送 1 个，失败 1 个')
    expect(markup).toContain('错误原因：')
    expect(markup).toContain('失败')
    expect(markup).toContain('已发送不代表消息已送达')
    expect(markup).not.toContain('重发')
    expect(markup).not.toContain('补发')
    expect(Array.from(mocks.buttons.keys()).sort()).toEqual(['发起新任务', '查看本次详情'])
  })

  it('shows failed digest detail with top-level reason, target metadata and null-channel explanation', () => {
    const detail = makeDetail({
      task_type: 'manual_domain_expiry_reminder',
      result: 'failed',
      error_code: 'unknown',
      summary: makeTaskLogSummaryFields({
        target_local_date: '2026-12-29',
        domain_count: 3,
        sent: null,
        failed: null,
      }),
      channels: null,
    })
    const markup = renderResult(makeRecord({ detail }))
    expect(markup).toContain('发送失败')
    expect(markup).toContain('失败原因：')
    expect(markup).toContain('目标当地日期 2026-12-29，命中到期域名 3 个')
    expect(markup).toContain('本次未记录渠道明细')
    expect(markup).toContain('共 2 个渠道，未记录渠道明细')
    expect(Array.from(mocks.buttons.keys()).sort()).toEqual(['发起新任务', '查看本次详情'])
  })

  it('shows skipped and no_work log outcomes distinctly from success', () => {
    const skipped = makeDetail({
      task_type: 'manual_domain_expiry_reminder',
      result: 'skipped',
      summary: makeTaskLogSummaryFields({
        reason_code: 'disabled',
        target_local_date: null,
        domain_count: null,
        sent: null,
        failed: null,
      }),
      channels: null,
    })
    const skippedMarkup = renderResult(makeRecord({ detail: skipped }))
    expect(skippedMarkup).toContain('已跳过')
    expect(skippedMarkup).toContain('通知功能已关闭')
    expect(skippedMarkup).toContain('本次未调用任何渠道，因此没有逐渠道结果。')
    expect(skippedMarkup).toContain('未记录目标当地日期')
    expect(skippedMarkup).not.toContain('发送成功')
    expect(Array.from(mocks.buttons.keys()).sort()).toEqual(['发起新任务', '查看本次详情'])

    const noWork = makeDetail({
      task_type: 'manual_domain_expiry_reminder',
      result: 'no_work',
      summary: makeTaskLogSummaryFields({
        reason_code: 'no_due_domains',
        target_local_date: '2026-12-29',
        domain_count: 0,
        sent: null,
        failed: null,
      }),
      channels: null,
    })
    const noWorkMarkup = renderResult(makeRecord({ detail: noWork }))
    expect(noWorkMarkup).toContain('无待办')
    expect(noWorkMarkup).toContain('今天没有命中的到期域名')
    expect(noWorkMarkup).toContain('本次未调用任何渠道，因此没有逐渠道结果。')
    expect(noWorkMarkup).toContain('目标当地日期 2026-12-29，命中到期域名 0 个')
  })

  it('marks replayed detail as the same request without sending again', () => {
    const markup = renderResult(makeRecord({ replayed: true }))
    expect(markup).toContain('这是同一请求的已有记录，本次没有再次发送。')
  })

  it('offers lookup for running/unknown detail and reflects lookup loading, not_found and error states', () => {
    const running = makeDetail({
      result: 'running',
      summary: makeTaskLogSummaryFields({ sent: null, failed: null }),
      channels: null,
    })
    const onLookup = vi.fn()
    const runningMarkup = renderResult(makeRecord({ detail: running, lookupAvailable: false }), {
      onLookup,
    })
    expect(runningMarkup).toContain('执行中')
    expect(runningMarkup).toContain('尚未记录渠道结果')
    expect(runningMarkup).toContain('查询执行结果')
    clickButton('查询执行结果')
    expect(onLookup).toHaveBeenCalledTimes(1)
    onLookup.mockClear()

    const loadingMarkup = renderResult(
      makeRecord({
        detail: running,
        lookupAvailable: false,
        lookup: { status: 'loading', errorCode: null, errorMessage: null },
      }),
      { onLookup },
    )
    expect(loadingMarkup).toContain('正在查询执行结果…')
    expect(loadingMarkup).toContain('aria-disabled="true"')
    expect(loadingMarkup).toContain('aria-busy="true"')
    const loadingProps = mocks.buttons.get('正在查询执行结果…')
    ;(loadingProps?.onClick as () => void)()
    expect(onLookup).not.toHaveBeenCalled()

    const notFoundMarkup = renderResult(
      makeRecord({
        detail: running,
        lookupAvailable: false,
        lookup: {
          status: 'not_found',
          errorCode: 'not_found',
          errorMessage: '最近 30 天内未查到该请求的执行记录；这不代表请求未发送。',
        },
      }),
    )
    expect(notFoundMarkup).toContain('再次查询执行结果')
    expect(notFoundMarkup).toContain('这不代表请求未发送')

    const errorMarkup = renderResult(
      makeRecord({
        detail: running,
        lookupAvailable: false,
        lookup: {
          status: 'error',
          errorCode: 'timeout',
          errorMessage: '查询执行结果失败（timeout）',
        },
      }),
    )
    expect(errorMarkup).toContain('role="alert"')
    expect(errorMarkup).toContain('查询执行结果失败（timeout）')
  })
})

describe('ManualExecutionResult uncertain and error phases', () => {
  it('shows uncertain outcome with lookup and explicit new task, never claiming failure or success', () => {
    const onLookup = vi.fn()
    const markup = renderResult(
      makeRecord({
        phase: 'uncertain',
        uncertainReason: 'timeout',
        errorCode: 'timeout',
        errorMessage: '请求超时，请稍后重试',
        lookupAvailable: true,
        detail: null,
      }),
      { onLookup },
    )
    expect(markup).toContain('结果待确认')
    expect(markup).toContain('执行结果待确认')
    expect(markup).toContain('不能视为发送失败或未发送')
    expect(markup).toContain('共选择 2 个渠道，渠道发送结果尚未确认')
    expect(markup).toContain('查询执行结果只读，使用本次同一请求编号')
    expect(Array.from(mocks.buttons.keys()).sort()).toEqual(['发起新任务', '查询执行结果'])
    clickButton('查询执行结果')
    expect(onLookup).toHaveBeenCalledTimes(1)
  })

  it('shows request_in_progress with lookup and no automatic polling implication', () => {
    const markup = renderResult(
      makeRecord({
        phase: 'uncertain',
        uncertainReason: 'request_in_progress',
        errorCode: 'request_in_progress',
        lookupAvailable: true,
        detail: null,
      }),
    )
    expect(markup).toContain('同一请求仍在执行中')
    expect(markup).toContain('不要重复发起')
    expect(markup).toContain('不会自动轮询')
  })

  it('shows execute result_mismatch as uncertain without exposing a detail link and keeps explicit lookup', () => {
    const onLookup = vi.fn()
    const markup = renderResult(
      makeRecord({
        phase: 'uncertain',
        uncertainReason: 'result_mismatch',
        errorCode: 'invalid_response',
        errorMessage: '服务端返回的任务记录与本次任务不一致',
        lookupAvailable: true,
        detail: null,
      }),
      { onLookup },
    )
    expect(markup).toContain('返回记录与本次任务不一致')
    expect(markup).toContain('未展示该记录')
    expect(markup).toContain('不能视为发送成功或失败')
    expect(markup).toContain('请勿重复发送')
    expect(markup).not.toContain('查看本次详情')
    expect(markup).not.toContain('已受理各渠道发送请求')
    expect(markup).not.toContain('已发送')
    expect(Array.from(mocks.buttons.keys()).sort()).toEqual(['发起新任务', '查询执行结果'])
    clickButton('查询执行结果')
    expect(onLookup).toHaveBeenCalledTimes(1)
  })

  it('shows uncertain lookup not_found without treating it as not sent', () => {
    const markup = renderResult(
      makeRecord({
        phase: 'uncertain',
        uncertainReason: 'network',
        lookupAvailable: true,
        detail: null,
        lookup: {
          status: 'not_found',
          errorCode: 'not_found',
          errorMessage: '最近 30 天内未查到该请求的执行记录；这不代表请求未发送。',
        },
      }),
    )
    expect(markup).toContain('执行结果待确认')
    expect(markup).toContain('这不代表请求未发送')
    expect(markup).toContain('再次查询执行结果')
  })

  it('shows request_conflict as not executed without lookup or success styling', () => {
    const onNewTask = vi.fn()
    const markup = renderResult(
      makeRecord({
        phase: 'error',
        errorCode: 'request_conflict',
        errorMessage: '请求编号与其它操作冲突，本次未执行发送',
        lookupAvailable: false,
        detail: null,
      }),
      { onNewTask },
    )
    expect(markup).toContain('请求编号冲突，本次未执行发送')
    expect(markup).toContain('未执行')
    expect(markup).toContain('本次未调用渠道')
    expect(markup).not.toContain('发送成功')
    expect(markup).not.toContain('查询执行结果')
    expect(markup).toContain('本次不会自动重试')
    expect(Array.from(mocks.buttons.keys())).toEqual(['发起新任务'])
    clickButton('发起新任务')
    expect(onNewTask).toHaveBeenCalledTimes(1)
  })

  it('shows trace-capable execution errors with lookup and refreshed log note', () => {
    const onLookup = vi.fn()
    const markup = renderResult(
      makeRecord({
        phase: 'error',
        errorCode: 'storage_error',
        errorMessage: '存储服务异常，请稍后查询执行结果',
        lookupAvailable: true,
        detail: null,
      }),
      { onLookup },
    )
    expect(markup).toContain('执行请求未成功')
    expect(markup).toContain('存储服务异常')
    expect(markup).toContain('本次请求可能已在服务端留下任务日志')
    expect(markup).toContain('任务日志列表已刷新')
    expect(Array.from(mocks.buttons.keys()).sort()).toEqual(['发起新任务', '查询执行结果'])
    clickButton('查询执行结果')
    expect(onLookup).toHaveBeenCalledTimes(1)
  })

  it('shows non-lookup errors such as unauthorized and invalid_input as not sent', () => {
    const unauthorized = renderResult(
      makeRecord({
        phase: 'error',
        errorCode: 'unauthorized',
        errorMessage: '登录状态已失效，请重新登录后重试',
        lookupAvailable: false,
        detail: null,
      }),
    )
    expect(unauthorized).toContain('登录状态已失效，未开始本次发送')
    expect(unauthorized).not.toContain('查询执行结果')
    expect(unauthorized).toContain('发起新任务')

    const invalid = renderResult(
      makeRecord({
        phase: 'error',
        errorCode: 'invalid_input',
        errorMessage: '请求内容无效',
        lookupAvailable: false,
        detail: null,
      }),
    )
    expect(invalid).toContain('请求内容无效，本次未发送')
    expect(invalid).toContain('本次未调用渠道')
  })
})
