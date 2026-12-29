import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationChannelDto } from '@loom/contracts/notifications'
import type { ManualNotificationPreviewDto, TaskLogDetailDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { notificationChannelsQueryKey } from '@/api/notifications'
import type { ManualPreviewState } from '../manual-preview-controller'
import type { ManualExecutionRecord } from '../manual-execution-controller'
import type { ManualChannelPickerProps } from '../ManualChannelPicker'
import type { ManualPreviewViewProps } from '../ManualPreviewView'
import type { ManualExecutionResultProps } from '../ManualExecutionResult'
import { ManualTriggerDialog } from '../ManualTriggerDialog'

const TOKEN = `v1.${'A'.repeat(43)}`
const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }

function childText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(childText).join('')
  if (typeof value === 'object' && value !== null && 'props' in value) {
    const props = (value as { props?: { children?: unknown } }).props
    return childText(props?.children)
  }
  return ''
}

interface PreviewApi {
  state: ManualPreviewState
  setInput: ReturnType<typeof vi.fn>
  previewNow: ReturnType<typeof vi.fn>
  invalidateForChannelChange: ReturnType<typeof vi.fn>
  invalidateForConfirmationStale: ReturnType<typeof vi.fn>
  reset: ReturnType<typeof vi.fn>
}

interface ExecutionMock {
  record: ManualExecutionRecord | null
  staleNotice: boolean
  startExecution: ReturnType<typeof vi.fn>
  lookup: ReturnType<typeof vi.fn>
  startNewTask: ReturnType<typeof vi.fn>
  acknowledgeStaleNotice: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted(() => ({
  states: [] as unknown[],
  refs: [] as { current: unknown }[],
  memos: [] as { value: unknown; deps: unknown[] | undefined }[],
  effects: [] as { cb: () => void | (() => void); deps: unknown[] | undefined }[],
  prevEffects: new Map<number, unknown[]>(),
  stateIndex: 0,
  refIndex: 0,
  memoIndex: 0,
  effectIndex: 0,
  buttons: new Map<string, Record<string, unknown>>(),
  typeButtons: new Map<string, Record<string, unknown>>(),
  dialogProps: {} as Record<string, unknown>,
  contentProps: {} as Record<string, unknown>,
  pickerProps: undefined as ManualChannelPickerProps | undefined,
  previewViewProps: undefined as ManualPreviewViewProps | undefined,
  resultProps: undefined as ManualExecutionResultProps | undefined,
  errorProps: undefined as
    | {
        title: string
        description?: string
        onRetry?: () => void
        retrying?: boolean
        variant?: string
      }
    | undefined,
  previewState: {
    status: 'idle',
    preview: null,
    errorCode: null,
    errorMessage: null,
    notice: null,
  } as ManualPreviewState,
  previewApi: undefined as unknown as PreviewApi,
  previewHookCalls: [] as { enabled: boolean; onChannelsInvalid?: () => void }[],
  execution: undefined as unknown as ExecutionMock,
  channelsQuery: {
    data: undefined as { channels: NotificationChannelDto[] } | undefined,
    isPending: false,
    isError: false,
    isFetching: false,
    isSuccess: true,
  },
  retry: {
    showError: false,
    retrying: false,
    retry: vi.fn(),
  },
  retryCalls: [] as { query: unknown; scope: unknown }[],
  queryCalls: [] as Record<string, unknown>[],
  queryClient: { invalidateQueries: vi.fn().mockResolvedValue(undefined) },
  onOpenChange: vi.fn(),
  onViewDetail: vi.fn(),
  onCloseAutoFocus: vi.fn(),
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: (initial: unknown) => {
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
    },
    useRef: (initial: unknown) => {
      const index = mocks.refIndex++
      if (index >= mocks.refs.length) mocks.refs[index] = { current: initial }
      return mocks.refs[index]
    },
    useMemo: (factory: () => unknown, deps: unknown[] | undefined) => {
      const index = mocks.memoIndex++
      const previous = mocks.memos[index]
      const changed =
        previous === undefined ||
        deps === undefined ||
        previous.deps === undefined ||
        previous.deps.length !== deps.length ||
        deps.some((value, depIndex) => !Object.is(value, previous.deps?.[depIndex]))
      if (changed) {
        mocks.memos[index] = { value: factory(), deps: deps ? [...deps] : undefined }
      }
      return mocks.memos[index].value
    },
    useEffect: (cb: () => void | (() => void), deps?: unknown[]) => {
      const index = mocks.effectIndex++
      mocks.effects[index] = { cb, deps }
    },
  }
})

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => mocks.queryClient,
  useQuery: (options: Record<string, unknown>) => {
    mocks.queryCalls.push(options)
    return mocks.channelsQuery
  },
}))

vi.mock('@/components/shared/use-query-retry', () => ({
  useQueryRetry: (query: unknown, scope: unknown) => {
    mocks.retryCalls.push({ query, scope })
    return mocks.retry
  },
}))

vi.mock('../use-manual-notification-preview', () => ({
  useManualNotificationPreview: (enabled: boolean, onChannelsInvalid?: () => void) => {
    mocks.previewHookCalls.push({ enabled, onChannelsInvalid })
    return mocks.previewApi
  },
}))

vi.mock('../use-manual-execution', () => ({
  useManualExecution: () => mocks.execution,
}))

vi.mock('../ManualChannelPicker', () => ({
  ManualChannelPicker: (props: ManualChannelPickerProps) => {
    mocks.pickerProps = props
    return <div data-stub="channel-picker" />
  },
}))

vi.mock('../ManualPreviewView', () => ({
  ManualPreviewView: (props: ManualPreviewViewProps) => {
    mocks.previewViewProps = props
    return <div data-stub="preview-view" />
  },
}))

vi.mock('../ManualExecutionResult', () => ({
  ManualExecutionResult: (props: ManualExecutionResultProps) => {
    mocks.resultProps = props
    return <div data-stub="execution-result">{props.record.phase}</div>
  },
}))

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: NonNullable<typeof mocks.errorProps>) => {
    mocks.errorProps = props
    return (
      <div data-stub="query-error-state" data-variant={props.variant}>
        <span>{props.title}</span>
        <span>{props.description}</span>
      </div>
    )
  },
}))

vi.mock('@/components/ui/dialog', () => {
  const passthrough =
    (tag: string, record?: Record<string, unknown>) =>
    ({ children, ...rest }: { children?: ReactNode } & Record<string, unknown>) => {
      if (record) Object.assign(record, rest)
      return <div data-stub={tag}>{children}</div>
    }
  return {
    Dialog: passthrough('dialog', mocks.dialogProps),
    DialogContent: passthrough('dialog-content', mocks.contentProps),
    DialogHeader: passthrough('dialog-header'),
    DialogTitle: passthrough('dialog-title'),
    DialogDescription: passthrough('dialog-description'),
  }
})

vi.mock('react/jsx-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-runtime')>()
  const capture = (props: unknown) => {
    if (typeof props !== 'object' || props === null) return
    const record = props as Record<string, unknown>
    if (record.role === 'radio' && typeof record.onClick === 'function') {
      const text = childText(record.children)
      if (text.includes('测试通知')) mocks.typeButtons.set('test', record)
      if (text.includes('域名到期提醒')) mocks.typeButtons.set('digest', record)
    }
    if (typeof record.onClick === 'function') {
      const text = childText(record.children).trim()
      if (
        text === '预览' ||
        text === '立即预览' ||
        text === '重新预览' ||
        text === '预览中…' ||
        text === '确认发送' ||
        text === '发送中…' ||
        text === '取消'
      ) {
        mocks.buttons.set(text, record)
      }
    }
  }
  return {
    ...actual,
    jsx: (...args: Parameters<typeof actual.jsx>) => {
      capture(args[1])
      return actual.jsx(...args)
    },
    jsxs: (...args: Parameters<typeof actual.jsxs>) => {
      capture(args[1])
      return actual.jsxs(...args)
    },
  }
})

vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-dev-runtime')>()
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      captureDev(args[1])
      return actual.jsxDEV(...args)
    },
  }
})

function captureDev(props: unknown) {
  if (typeof props !== 'object' || props === null) return
  const record = props as Record<string, unknown>
  if (record.role === 'radio' && typeof record.onClick === 'function') {
    const text = childText(record.children)
    if (text.includes('测试通知')) mocks.typeButtons.set('test', record)
    if (text.includes('域名到期提醒')) mocks.typeButtons.set('digest', record)
  }
  if (typeof record.onClick === 'function') {
    const text = childText(record.children).trim()
    if (
      text === '预览' ||
      text === '立即预览' ||
      text === '重新预览' ||
      text === '预览中…' ||
      text === '确认发送' ||
      text === '发送中…' ||
      text === '取消'
    ) {
      mocks.buttons.set(text, record)
    }
  }
}

function makeChannel(overrides: Partial<NotificationChannelDto> = {}): NotificationChannelDto {
  return {
    id: 1,
    type: 'webhook',
    name: '主 Webhook',
    enabled: true,
    hint: 'hooks.example.com/••••',
    lastDelivery: null,
    createdAt: '2026-12-29T00:00:00.000Z',
    updatedAt: '2026-12-29T00:00:00.000Z',
    ...overrides,
  }
}

function defaultChannels(): NotificationChannelDto[] {
  return [
    makeChannel({ id: 1 }),
    makeChannel({ id: 2, type: 'telegram', name: '告警群' }),
    makeChannel({ id: 3, type: 'discord', name: '已停用渠道', enabled: false }),
  ]
}

function makePreview(
  overrides: Partial<ManualNotificationPreviewDto> = {},
): ManualNotificationPreviewDto {
  const ids = overrides.channel_ids ?? [1, 2]
  const type = overrides.task_type ?? 'manual_notification_test'
  const skip = overrides.skip_reason ?? null
  return {
    task_type: type,
    channel_ids: [...ids],
    channels: [...ids].map((id) => ({
      id,
      type: id === 2 ? ('telegram' as const) : ('webhook' as const),
      name: id === 2 ? '告警群' : '主 Webhook',
      hint: `hint-${id}`,
      content:
        skip === null
          ? { title: id === 2 ? 'Telegram 标题' : 'Webhook 标题', lines: [`内容 ${id}`] }
          : null,
    })),
    target_local_date:
      type === 'manual_domain_expiry_reminder' && skip !== 'disabled' ? '2026-12-29' : null,
    domain_count: type === 'manual_domain_expiry_reminder' && skip !== 'disabled' ? 2 : null,
    skip_reason: skip,
    confirm_token: TOKEN,
    ...overrides,
  }
}

function makeDetail(overrides: Partial<TaskLogDetailDto> = {}): TaskLogDetailDto {
  return {
    id: 990,
    task_type: 'manual_notification_test',
    trigger_source: 'manual',
    runtime: 'worker',
    result: 'success',
    error_code: null,
    planned_at: '2026-12-29T10:00:00.000Z',
    started_at: '2026-12-29T10:00:00.000Z',
    finished_at: '2026-12-29T10:00:01.000Z',
    duration_ms: 1000,
    summary: {
      reason_code: null,
      target_local_date: null,
      domain_count: null,
      inserted: null,
      released: null,
      exhausted: null,
      sent: 2,
      failed: 0,
      retried: null,
      expired: null,
      skipped: null,
      processing_errors: null,
      deleted: null,
      batches: null,
      complete: null,
    },
    steps: null,
    channels: [
      { channel_id: 1, type: 'webhook', status: 'sent', error_code: null },
      { channel_id: 2, type: 'telegram', status: 'sent', error_code: null },
    ],
    ...overrides,
  }
}

function makeRecord(overrides: Partial<ManualExecutionRecord> = {}): ManualExecutionRecord {
  return {
    requestId: 'manual-0123456789abcdef0123456789abcdef',
    taskType: 'manual_notification_test',
    channelIds: [1, 2],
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

function runEffects() {
  for (let index = 0; index < mocks.effects.length; index += 1) {
    const effect = mocks.effects[index]
    if (effect === undefined) continue
    const previous = mocks.prevEffects.get(index)
    const changed =
      previous === undefined ||
      effect.deps === undefined ||
      previous.length !== effect.deps.length ||
      effect.deps.some((value, depIndex) => !Object.is(value, previous[depIndex]))
    if (changed) {
      mocks.prevEffects.set(index, effect.deps ? [...effect.deps] : [])
      effect.cb()
    }
  }
}

function setPreviewState(state: ManualPreviewState) {
  mocks.previewState = state
}

function clearRecord(record: Record<string, unknown>) {
  for (const key of Object.keys(record)) delete record[key]
}

function setChannels(channels: NotificationChannelDto[]) {
  mocks.channelsQuery = {
    ...mocks.channelsQuery,
    data: { channels },
    isPending: false,
    isError: false,
    isSuccess: true,
  }
}

function renderDialog(overrides: Partial<Parameters<typeof ManualTriggerDialog>[0]> = {}) {
  mocks.stateIndex = 0
  mocks.refIndex = 0
  mocks.memoIndex = 0
  mocks.effectIndex = 0
  mocks.effects = []
  mocks.buttons = new Map()
  mocks.typeButtons = new Map()
  clearRecord(mocks.dialogProps)
  clearRecord(mocks.contentProps)
  mocks.pickerProps = undefined
  mocks.previewViewProps = undefined
  mocks.resultProps = undefined
  mocks.errorProps = undefined
  mocks.queryCalls = []
  mocks.previewHookCalls = []
  const markup = renderToStaticMarkup(
    <ManualTriggerDialog
      open
      onOpenChange={mocks.onOpenChange}
      systemTimeZone={SHANGHAI}
      onViewDetail={mocks.onViewDetail}
      onCloseAutoFocus={mocks.onCloseAutoFocus}
      {...overrides}
    />,
  )
  runEffects()
  return markup
}

function click(label: string) {
  const props = mocks.buttons.get(label)
  if (props === undefined) throw new Error(`missing button ${label}`)
  const onClick = props.onClick
  if (typeof onClick !== 'function') throw new Error(`button ${label} has no onClick`)
  ;(onClick as () => void)()
}

function clickPreview() {
  const label = ['预览', '立即预览', '重新预览', '预览中…'].find((item) => mocks.buttons.has(item))
  if (label === undefined) throw new Error('missing preview button')
  click(label)
  return mocks.buttons.get(label)
}

function clickType(kind: 'test' | 'digest') {
  const props = mocks.typeButtons.get(kind)
  if (props === undefined) throw new Error(`missing type option ${kind}`)
  ;(props.onClick as () => void)()
}

function selectChannels(ids: number[]) {
  const picker = mocks.pickerProps
  if (picker === undefined) throw new Error('missing picker props')
  picker.onChange(ids)
}

beforeEach(() => {
  mocks.states = []
  mocks.refs = []
  mocks.memos = []
  mocks.prevEffects = new Map()
  mocks.stateIndex = 0
  mocks.refIndex = 0
  mocks.memoIndex = 0
  mocks.effectIndex = 0
  mocks.buttons = new Map()
  mocks.typeButtons = new Map()
  clearRecord(mocks.dialogProps)
  clearRecord(mocks.contentProps)
  mocks.pickerProps = undefined
  mocks.previewViewProps = undefined
  mocks.resultProps = undefined
  mocks.errorProps = undefined
  mocks.previewState = {
    status: 'idle',
    preview: null,
    errorCode: null,
    errorMessage: null,
    notice: null,
  } as ManualPreviewState
  mocks.previewApi = {
    get state() {
      return mocks.previewState
    },
    setInput: vi.fn(),
    previewNow: vi.fn(),
    invalidateForChannelChange: vi.fn(),
    invalidateForConfirmationStale: vi.fn(),
    reset: vi.fn(),
  }
  mocks.previewHookCalls = []
  mocks.execution = {
    record: null,
    staleNotice: false,
    startExecution: vi.fn(() => ({
      accepted: true,
      requestId: 'manual-0123456789abcdef0123456789abcdef',
      completion: Promise.resolve(),
    })),
    lookup: vi.fn(),
    startNewTask: vi.fn(() => true),
    acknowledgeStaleNotice: vi.fn(() => {
      if (mocks.execution !== undefined) mocks.execution.staleNotice = false
    }),
  }
  mocks.channelsQuery = {
    data: { channels: defaultChannels() },
    isPending: false,
    isError: false,
    isFetching: false,
    isSuccess: true,
  }
  mocks.retry = { showError: false, retrying: false, retry: vi.fn() }
  mocks.retryCalls = []
  mocks.queryCalls = []
  mocks.queryClient.invalidateQueries.mockClear()
  mocks.onOpenChange.mockClear()
  mocks.onViewDetail.mockClear()
  mocks.onCloseAutoFocus.mockClear()
})

describe('ManualTriggerDialog configuration view', () => {
  it('shows only two task types, defaults safely to test notification and blocks premature confirm', () => {
    const markup = renderDialog()

    expect(markup).toContain('手动触发通知')
    expect(markup).toContain('仅支持测试通知与域名到期提醒')
    expect(markup).toContain('手动触发不会改变自动提醒计划；不同主动操作可能重复发送。')
    expect(markup).toContain('只提供以下两种固定类型')
    expect(markup).not.toContain('历史失败重发')
    expect(mocks.typeButtons.size).toBe(2)
    expect(mocks.typeButtons.get('test')?.['aria-checked']).toBe(true)
    expect(mocks.typeButtons.get('digest')?.['aria-checked']).toBe(false)
    expect(mocks.pickerProps).toMatchObject({
      channels: mocks.channelsQuery.data?.channels,
      loading: false,
      failed: false,
      retrying: false,
      selectedIds: [],
      disabled: false,
    })
    expect(mocks.previewHookCalls.at(-1)?.enabled).toBe(true)
    expect(mocks.queryCalls.at(-1)).toMatchObject({
      queryKey: notificationChannelsQueryKey,
      enabled: true,
    })
    expect(mocks.retryCalls.at(-1)).toEqual({
      query: mocks.channelsQuery,
      scope: 'manual-trigger-channels',
    })
    expect(markup).toContain('请先选择至少一个已启用的渠道')
    expect(mocks.buttons.get('预览')?.['aria-disabled']).toBe(true)
    expect(mocks.buttons.get('确认发送')?.['aria-disabled']).toBe(true)
    expect(markup).toContain(
      '确认发送会按当前预览对应的任务类型、完整渠道列表与确认令牌发起一次执行请求。',
    )
    expect(mocks.dialogProps.open).toBe(true)
    expect(mocks.contentProps.closeDisabled).toBeUndefined()
    expect(mocks.contentProps.onCloseAutoFocus).toBe(mocks.onCloseAutoFocus)

    clickPreview()
    click('确认发送')
    expect(mocks.previewApi.previewNow).not.toHaveBeenCalled()
    expect(mocks.execution.startExecution).not.toHaveBeenCalled()
    click('取消')
    expect(mocks.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('passes disabled query and preview state when the dialog is closed', () => {
    renderDialog({ open: false })
    expect(mocks.previewHookCalls.at(-1)?.enabled).toBe(false)
    expect(mocks.queryCalls.at(-1)?.enabled).toBe(false)
  })

  it('wires channel loading, failure and retry without exposing unavailable selection', () => {
    mocks.channelsQuery = {
      data: undefined,
      isPending: true,
      isError: false,
      isFetching: true,
      isSuccess: false,
    }
    renderDialog()
    expect(mocks.pickerProps).toMatchObject({ loading: true, failed: false })
    expect(mocks.pickerProps?.channels).toEqual([])

    mocks.retry = { showError: true, retrying: true, retry: vi.fn() }
    mocks.channelsQuery = {
      data: undefined,
      isPending: false,
      isError: true,
      isFetching: false,
      isSuccess: false,
    }
    renderDialog()
    expect(mocks.pickerProps).toMatchObject({ loading: false, failed: true, retrying: true })
    expect(mocks.pickerProps?.channels).toEqual([])
    mocks.pickerProps?.onRetry()
    expect(mocks.retry.retry).toHaveBeenCalledTimes(1)
    expect(mocks.buttons.get('预览')?.['aria-disabled']).toBe(true)
  })

  it('refreshes read-only channels when the preview hook reports invalid channels', () => {
    renderDialog()
    const onInvalid = mocks.previewHookCalls.at(-1)?.onChannelsInvalid
    expect(typeof onInvalid).toBe('function')
    onInvalid?.()
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: notificationChannelsQueryKey,
    })
  })
})

describe('ManualTriggerDialog selection, preview and confirmation', () => {
  it('sorts explicit selections, ignores disabled/missing ids, switches types and clears active preview channel', () => {
    renderDialog()
    selectChannels([2, 1, 2, 3, 99])
    expect(mocks.previewApi.setInput).toHaveBeenLastCalledWith('manual_notification_test', [1, 2], {
      auto: true,
    })

    renderDialog()
    expect(mocks.pickerProps?.selectedIds).toEqual([1, 2])
    expect(mocks.buttons.get('预览')?.['aria-disabled']).toBeFalsy()
    clickPreview()
    expect(mocks.previewApi.previewNow).toHaveBeenCalledTimes(1)

    clickType('digest')
    expect(mocks.previewApi.setInput).toHaveBeenLastCalledWith(
      'manual_domain_expiry_reminder',
      [1, 2],
      { auto: true },
    )
    renderDialog()
    expect(mocks.typeButtons.get('digest')?.['aria-checked']).toBe(true)
    expect(mocks.typeButtons.get('test')?.['aria-checked']).toBe(false)
    expect(mocks.pickerProps?.selectedIds).toEqual([1, 2])

    clickType('test')
    expect(mocks.previewApi.setInput).toHaveBeenLastCalledWith('manual_notification_test', [1, 2], {
      auto: true,
    })
  })

  it('renders preview states with exact explicit preview labels, error recovery and active channel switching', () => {
    renderDialog()
    selectChannels([1, 2])
    setPreviewState({
      status: 'debouncing',
      preview: null,
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    renderDialog()
    expect(mocks.buttons.has('立即预览')).toBe(true)
    expect(mocks.buttons.get('立即预览')?.['aria-disabled']).toBeFalsy()
    expect(mocks.pickerProps?.selectedIds).toEqual([1, 2])
    click('立即预览')
    expect(mocks.previewApi.previewNow).toHaveBeenCalledTimes(1)

    setPreviewState({
      status: 'loading',
      preview: null,
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    const loadingMarkup = renderDialog()
    expect(loadingMarkup).toContain('正在生成预览…')
    expect(mocks.buttons.get('预览中…')?.['aria-disabled']).toBe(true)
    expect(mocks.buttons.get('预览中…')?.['aria-busy']).toBe(true)
    click('预览中…')
    expect(mocks.previewApi.previewNow).toHaveBeenCalledTimes(1)

    setPreviewState({
      status: 'error',
      preview: null,
      errorCode: 'timeout',
      errorMessage: '请求超时，请稍后重试',
      notice: null,
    })
    const errorMarkup = renderDialog()
    expect(errorMarkup).toContain('预览生成失败。')
    expect(errorMarkup).toContain('请求超时，请稍后重试')
    expect(mocks.errorProps).toMatchObject({
      title: '预览生成失败。',
      description: '请求超时，请稍后重试',
      variant: 'compact',
      retrying: false,
    })
    expect(mocks.buttons.get('重新预览')?.['aria-disabled']).toBeFalsy()
    mocks.errorProps?.onRetry?.()
    expect(mocks.previewApi.previewNow).toHaveBeenCalledTimes(2)

    setPreviewState({
      status: 'ready',
      preview: makePreview({ channel_ids: [1, 2] }),
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    const readyMarkup = renderDialog()
    expect(readyMarkup).not.toContain('预览生成失败。')
    expect(mocks.previewViewProps?.preview).toMatchObject({ channel_ids: [1, 2] })
    expect(mocks.previewViewProps?.systemTimeZone).toBe(SHANGHAI)
    expect(mocks.previewViewProps?.activeChannelId).toBeNull()
    mocks.previewViewProps?.onActiveChannelChange(2)
    renderDialog()
    expect(mocks.previewViewProps?.activeChannelId).toBe(2)
  })

  it('shows explicit notice copy and focuses the preview button for channel/stale invalidation', () => {
    renderDialog()
    selectChannels([1, 2])
    const focusPreview = vi.fn()
    mocks.refs[6].current = { focus: focusPreview }
    setPreviewState({
      status: 'idle',
      preview: null,
      errorCode: null,
      errorMessage: null,
      notice: 'channels_changed',
    })
    const changedMarkup = renderDialog()
    expect(changedMarkup).toContain('渠道列表已发生变化，当前预览已失效')
    expect(mocks.buttons.get('重新预览')?.['aria-disabled']).toBeFalsy()
    expect(focusPreview).toHaveBeenCalledTimes(1)

    focusPreview.mockClear()
    mocks.refs[6].current = { focus: focusPreview }
    setPreviewState({
      status: 'ready',
      preview: makePreview({ channel_ids: [1, 2] }),
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    mocks.execution.staleNotice = true
    const staleMarkup = renderDialog()
    expect(staleMarkup).toContain('预览内容或渠道配置已变化，旧预览与确认已失效')
    expect(staleMarkup).not.toContain('当前预览不会实际发送')
    expect(mocks.previewViewProps).toBeUndefined()
    expect(mocks.buttons.get('确认发送')?.['aria-disabled']).toBe(true)
    expect(mocks.previewApi.invalidateForConfirmationStale).toHaveBeenCalledTimes(1)
    expect(mocks.execution.acknowledgeStaleNotice).toHaveBeenCalledTimes(1)
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: notificationChannelsQueryKey,
    })
    expect(focusPreview).toHaveBeenCalledTimes(1)
  })

  it('only allows confirm after a matching current preview and sends its exact type, full ids and token', () => {
    renderDialog()
    selectChannels([2, 1])
    const preview = makePreview({ channel_ids: [1, 2] })
    setPreviewState({
      status: 'ready',
      preview,
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    renderDialog()
    expect(mocks.buttons.get('确认发送')?.['aria-disabled']).toBeFalsy()

    visitConfirm()
    expect(mocks.execution.startExecution).toHaveBeenCalledTimes(1)
    expect(mocks.execution.startExecution).toHaveBeenCalledWith({
      taskType: 'manual_notification_test',
      channelIds: [1, 2],
      confirmToken: TOKEN,
    })

    function visitConfirm() {
      click('确认发送')
      click('确认发送')
    }
  })

  it('shows skip confirmation copy but still covers explicit skip execution with preview token', () => {
    renderDialog()
    selectChannels([1, 2])
    clickType('digest')
    const preview = makePreview({
      task_type: 'manual_domain_expiry_reminder',
      skip_reason: 'disabled',
      target_local_date: null,
      domain_count: null,
    })
    setPreviewState({
      status: 'ready',
      preview,
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    const markup = renderDialog()
    expect(markup).toContain('当前预览不会实际发送')
    expect(markup).toContain('「已跳过」')
    expect(markup).not.toContain('「无待办」')
    expect(mocks.previewViewProps?.preview.skip_reason).toBe('disabled')
    expect(mocks.buttons.get('确认发送')?.['aria-disabled']).toBeFalsy()
    click('确认发送')
    expect(mocks.execution.startExecution).toHaveBeenCalledWith({
      taskType: 'manual_domain_expiry_reminder',
      channelIds: [1, 2],
      confirmToken: TOKEN,
    })

    mocks.execution.startExecution.mockClear()
    setPreviewState({
      status: 'ready',
      preview: makePreview({
        task_type: 'manual_domain_expiry_reminder',
        skip_reason: 'no_due_domains',
      }),
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    const noDueMarkup = renderDialog()
    expect(noDueMarkup).toContain('「无待办」')
  })

  it('blocks confirm when the ready preview does not match the current selection', () => {
    renderDialog()
    selectChannels([1, 2])
    setPreviewState({
      status: 'ready',
      preview: makePreview({ channel_ids: [1] }),
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    const markup = renderDialog()
    expect(markup).toContain('当前选择已变化，旧预览已失效')
    expect(mocks.previewViewProps).toBeUndefined()
    expect(mocks.buttons.get('确认发送')?.['aria-disabled']).toBe(true)
    click('确认发送')
    expect(mocks.execution.startExecution).not.toHaveBeenCalled()

    setPreviewState({
      status: 'ready',
      preview: makePreview({
        task_type: 'manual_domain_expiry_reminder',
        channel_ids: [1, 2],
      }),
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    const typeMismatch = renderDialog()
    expect(typeMismatch).toContain('当前选择已变化，旧预览已失效')
    expect(mocks.buttons.get('确认发送')?.['aria-disabled']).toBe(true)
  })

  it('resets the submit lock when execution is rejected without starting', () => {
    renderDialog()
    selectChannels([1, 2])
    setPreviewState({
      status: 'ready',
      preview: makePreview(),
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    renderDialog()
    mocks.execution.startExecution.mockReturnValueOnce({
      accepted: false,
      reason: 'busy',
    })
    click('确认发送')
    expect(mocks.execution.startExecution).toHaveBeenCalledTimes(1)
    expect(mocks.states[3]).toBe(false)
    click('确认发送')
    expect(mocks.execution.startExecution).toHaveBeenCalledTimes(2)
    expect(mocks.states[3]).toBe(true)
  })
})

describe('ManualTriggerDialog executing lock and result view', () => {
  function prepareExecuting() {
    renderDialog()
    selectChannels([1, 2])
    setPreviewState({
      status: 'ready',
      preview: makePreview(),
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    renderDialog()
    click('确认发送')
    mocks.execution.record = makeRecord({ phase: 'executing', detail: null })
    renderDialog()
  }

  it('keeps the config view locked while executing without allowing close, switch or second send', () => {
    prepareExecuting()
    const markup = renderDialog()
    expect(markup).toContain('执行请求已提交，正在等待服务端结果')
    expect(mocks.resultProps).toBeUndefined()
    expect(mocks.buttons.get('发送中…')?.['aria-disabled']).toBe(true)
    expect(mocks.buttons.get('发送中…')?.['aria-busy']).toBe(true)
    expect(mocks.buttons.get('取消')?.['aria-disabled']).toBe(true)
    expect(mocks.buttons.get('预览')?.['aria-disabled']).toBe(true)
    expect(mocks.typeButtons.get('test')?.['aria-disabled']).toBe(true)
    expect(mocks.pickerProps?.disabled).toBe(true)
    expect(mocks.contentProps.closeDisabled).toBe(true)

    const setInputCalls = mocks.previewApi.setInput.mock.calls.length
    const startCalls = mocks.execution.startExecution.mock.calls.length
    click('发送中…')
    click('取消')
    clickPreview()
    clickType('digest')
    mocks.pickerProps?.onChange([2])
    expect(mocks.execution.startExecution).toHaveBeenCalledTimes(startCalls)
    expect(mocks.previewApi.setInput).toHaveBeenCalledTimes(setInputCalls)
    expect(mocks.previewApi.previewNow).not.toHaveBeenCalled()
    expect(mocks.onOpenChange).not.toHaveBeenCalled()

    const rootOpen = mocks.dialogProps.onOpenChange as (open: boolean) => void
    rootOpen(false)
    expect(mocks.onOpenChange).not.toHaveBeenCalled()
    const escape = { preventDefault: vi.fn() }
    ;(mocks.contentProps.onEscapeKeyDown as (event: typeof escape) => void)(escape)
    expect(escape.preventDefault).toHaveBeenCalled()
    const outside = { preventDefault: vi.fn() }
    ;(mocks.contentProps.onInteractOutside as (event: typeof outside) => void)(outside)
    expect(outside.preventDefault).toHaveBeenCalled()
  })

  it('allows escape and outside close when not busy', () => {
    renderDialog()
    const escape = { preventDefault: vi.fn() }
    ;(mocks.contentProps.onEscapeKeyDown as (event: typeof escape) => void)(escape)
    expect(escape.preventDefault).not.toHaveBeenCalled()
    const outside = { preventDefault: vi.fn() }
    ;(mocks.contentProps.onInteractOutside as (event: typeof outside) => void)(outside)
    expect(outside.preventDefault).not.toHaveBeenCalled()
  })

  it('hands off to the result view after execution completes and wires detail, lookup and new task reset', () => {
    prepareExecuting()
    const detail = makeDetail()
    mocks.execution.record = makeRecord({ phase: 'detail', detail })
    const markup = renderDialog()
    expect(markup).not.toContain('执行请求已提交')
    expect(mocks.buttons.has('确认发送')).toBe(false)
    expect(mocks.buttons.has('取消')).toBe(false)
    expect(mocks.resultProps).toMatchObject({
      record: mocks.execution.record,
    })

    mocks.resultProps?.onLookup()
    expect(mocks.execution.lookup).toHaveBeenCalledTimes(1)
    mocks.resultProps?.onViewDetail(detail)
    expect(mocks.onViewDetail).toHaveBeenCalledWith(detail)
    expect(mocks.onOpenChange).not.toHaveBeenCalled()

    const focusTestType = vi.fn()
    mocks.refs[7].current = { focus: focusTestType }
    mocks.resultProps?.onNewTask()
    expect(mocks.execution.startNewTask).toHaveBeenCalledTimes(1)
    expect(mocks.previewApi.reset).toHaveBeenCalledTimes(1)
    mocks.execution.record = null
    renderDialog()
    expect(mocks.pickerProps?.selectedIds).toEqual([])
    expect(mocks.typeButtons.get('test')?.['aria-checked']).toBe(true)
    expect(focusTestType).toHaveBeenCalledTimes(1)
  })

  it('shows executing result view on remount and guards result callbacks while executing', () => {
    mocks.execution.record = makeRecord({ phase: 'executing', detail: null })
    renderDialog()
    expect(mocks.buttons.has('确认发送')).toBe(false)
    expect(mocks.buttons.has('取消')).toBe(false)
    expect(mocks.resultProps?.record.phase).toBe('executing')
    expect(mocks.contentProps.closeDisabled).toBe(true)
    mocks.resultProps?.onLookup()
    mocks.resultProps?.onViewDetail(makeDetail())
    mocks.resultProps?.onNewTask()
    expect(mocks.execution.lookup).not.toHaveBeenCalled()
    expect(mocks.onViewDetail).not.toHaveBeenCalled()
    expect(mocks.execution.startNewTask).not.toHaveBeenCalled()
    const rootOpen = mocks.dialogProps.onOpenChange as (open: boolean) => void
    rootOpen(false)
    expect(mocks.onOpenChange).not.toHaveBeenCalled()
  })

  it('does not reset when starting a new task is rejected', () => {
    mocks.execution.record = makeRecord()
    mocks.execution.startNewTask = vi.fn(() => false)
    renderDialog()
    mocks.resultProps?.onNewTask()
    expect(mocks.previewApi.reset).not.toHaveBeenCalled()
    renderDialog()
    expect(mocks.resultProps).toBeDefined()
  })
})

describe('ManualTriggerDialog stale focus priority after remount', () => {
  it('focuses the reselect control instead of overriding with generic return-to-config when no valid selection exists', () => {
    mocks.execution.record = makeRecord({ phase: 'executing', detail: null })
    renderDialog()
    expect(mocks.resultProps?.record.phase).toBe('executing')
    expect(mocks.refs[8].current).toBe(true)

    const focusPreview = vi.fn()
    const focusTestType = vi.fn()
    mocks.refs[6].current = { focus: focusPreview }
    mocks.refs[7].current = { focus: focusTestType }
    mocks.execution.record = null
    mocks.execution.staleNotice = true
    const markup = renderDialog()

    expect(markup).toContain('预览内容或渠道配置已变化，旧预览与确认已失效')
    expect(mocks.previewApi.invalidateForConfirmationStale).toHaveBeenCalledTimes(1)
    expect(mocks.execution.acknowledgeStaleNotice).toHaveBeenCalledTimes(1)
    expect(focusTestType).toHaveBeenCalledTimes(1)
    expect(focusPreview).not.toHaveBeenCalled()
    expect(mocks.execution.startExecution).not.toHaveBeenCalled()
    expect(mocks.buttons.get('确认发送')?.['aria-disabled']).toBe(true)
  })

  it('focuses the preview button for stale invalidation when an explicit valid selection exists', () => {
    renderDialog()
    selectChannels([1, 2])
    mocks.execution.record = makeRecord({ phase: 'executing', detail: null })
    renderDialog()
    expect(mocks.resultProps?.record.phase).toBe('executing')
    expect(mocks.refs[8].current).toBe(true)

    const focusPreview = vi.fn()
    const focusTestType = vi.fn()
    mocks.refs[6].current = { focus: focusPreview }
    mocks.refs[7].current = { focus: focusTestType }
    mocks.execution.record = null
    mocks.execution.staleNotice = true
    const markup = renderDialog()

    expect(markup).toContain('预览内容或渠道配置已变化，旧预览与确认已失效')
    expect(focusPreview).toHaveBeenCalledTimes(1)
    expect(focusTestType).not.toHaveBeenCalled()
    expect(mocks.execution.startExecution).not.toHaveBeenCalled()
    expect(mocks.resultProps).toBeUndefined()
    expect(mocks.pickerProps?.selectedIds).toEqual([1, 2])
  })

  it('keeps normal new-task return-to-config focus when no invalidation notice is present', () => {
    mocks.execution.record = makeRecord({ phase: 'executing', detail: null })
    renderDialog()
    const focusPreview = vi.fn()
    const focusTestType = vi.fn()
    mocks.refs[6].current = { focus: focusPreview }
    mocks.refs[7].current = { focus: focusTestType }
    mocks.execution.record = null
    renderDialog()
    expect(focusTestType).toHaveBeenCalledTimes(1)
    expect(focusPreview).not.toHaveBeenCalled()
  })
})

describe('ManualTriggerDialog background channel changes', () => {
  it('ignores background additions and unselected edits without auto-selecting new channels', () => {
    renderDialog()
    selectChannels([1])
    setPreviewState({
      status: 'ready',
      preview: makePreview({ channel_ids: [1] }),
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
    renderDialog()

    setChannels([
      makeChannel({ id: 1 }),
      makeChannel({ id: 2, type: 'telegram', name: '告警群改名' }),
      makeChannel({ id: 3, type: 'discord', name: '已停用渠道', enabled: false }),
      makeChannel({ id: 4, type: 'webhook', name: '后台新增渠道' }),
    ])
    renderDialog()
    expect(mocks.previewApi.invalidateForChannelChange).not.toHaveBeenCalled()
    expect(mocks.pickerProps?.selectedIds).toEqual([1])
    expect(mocks.previewViewProps?.preview.channel_ids).toEqual([1])
  })

  it('invalidates preview and keeps explicit selection when a selected channel is modified', () => {
    renderDialog()
    selectChannels([1])
    const setInputCalls = mocks.previewApi.setInput.mock.calls.length
    setChannels([makeChannel({ id: 1, name: '主 Webhook 已编辑' }), ...defaultChannels().slice(1)])
    renderDialog()
    expect(mocks.previewApi.setInput).toHaveBeenCalledTimes(setInputCalls + 1)
    expect(mocks.previewApi.setInput).toHaveBeenLastCalledWith('manual_notification_test', [1], {
      auto: false,
    })
    expect(mocks.previewApi.invalidateForChannelChange).toHaveBeenCalledTimes(1)
    expect(mocks.pickerProps?.selectedIds).toEqual([1])

    setPreviewState({
      status: 'idle',
      preview: null,
      errorCode: null,
      errorMessage: null,
      notice: 'channels_changed',
    })
    const markup = renderDialog()
    expect(markup).toContain('渠道列表已发生变化，当前预览已失效')
    expect(mocks.buttons.get('确认发送')?.['aria-disabled']).toBe(true)
  })

  it('prunes selected channels when they are disabled or deleted and invalidates preview', () => {
    renderDialog()
    selectChannels([1, 2])
    const setInputCalls = mocks.previewApi.setInput.mock.calls.length
    setChannels([makeChannel({ id: 1 }), makeChannel({ id: 2, enabled: false })])
    renderDialog()
    expect(mocks.previewApi.setInput).toHaveBeenLastCalledWith('manual_notification_test', [1], {
      auto: false,
    })
    expect(mocks.previewApi.setInput).toHaveBeenCalledTimes(setInputCalls + 1)
    expect(mocks.previewApi.invalidateForChannelChange).toHaveBeenCalledTimes(1)
    renderDialog()
    expect(mocks.pickerProps?.selectedIds).toEqual([1])

    mocks.previewApi.setInput.mockClear()
    mocks.previewApi.invalidateForChannelChange.mockClear()
    setChannels([makeChannel({ id: 2, enabled: false })])
    renderDialog()
    expect(mocks.previewApi.setInput).toHaveBeenLastCalledWith('manual_notification_test', [], {
      auto: false,
    })
    expect(mocks.previewApi.invalidateForChannelChange).toHaveBeenCalledTimes(1)
    renderDialog()
    expect(mocks.pickerProps?.selectedIds).toEqual([])
  })

  it('defers background channel processing while an execution is in flight', () => {
    mocks.execution.record = makeRecord({ phase: 'executing', detail: null })
    renderDialog()
    const calls = mocks.previewApi.invalidateForChannelChange.mock.calls.length
    setChannels([makeChannel({ id: 1, enabled: false })])
    renderDialog()
    expect(mocks.previewApi.invalidateForChannelChange).toHaveBeenCalledTimes(calls)
    expect(mocks.previewApi.setInput).not.toHaveBeenCalled()
  })
})
