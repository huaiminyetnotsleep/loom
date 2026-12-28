import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { OperationLogDetailDto, OperationLogTarget } from '@loom/contracts/operation-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { ApiError } from '@/api'
import { describeOperationLogTime } from '../operation-log-time'
import { OperationLogDetailSheet } from '../OperationLogDetailSheet'
import { makeOperationLogDetail, makeOperationLogSummary } from './fixtures'

const mocks = vi.hoisted(() => ({
  query: {
    data: undefined as OperationLogDetailDto | undefined,
    isError: false,
    isPending: false,
    isFetching: false,
    isSuccess: false,
    refetch: vi.fn(),
  },
  detailCalls: [] as { id: number; enabled: boolean }[],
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

vi.mock('../use-operation-log-detail', () => ({
  useOperationLogDetail: (id: number, enabled: boolean) => {
    mocks.detailCalls.push({ id, enabled })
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

const summary = makeOperationLogSummary()
const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }
const NEW_YORK: EffectiveTimeZone = { kind: 'iana', name: 'America/New_York' }

function renderSheet(
  log = makeOperationLogSummary() as typeof summary | null,
  timeZone: EffectiveTimeZone | null = SHANGHAI,
) {
  return renderToStaticMarkup(
    <OperationLogDetailSheet
      log={log}
      timeZone={timeZone}
      onOpenChange={vi.fn()}
      onCloseAutoFocus={vi.fn()}
    />,
  )
}

function showDetail(overrides: Partial<OperationLogDetailDto> = {}) {
  mocks.query.data = makeOperationLogDetail(overrides)
  mocks.query.isError = false
  mocks.query.isSuccess = true
}

beforeEach(() => {
  mocks.query = {
    data: undefined,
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

describe('OperationLogDetailSheet visibility and loading', () => {
  it('renders nothing and does not query when closed from the start', () => {
    const markup = renderSheet(null)

    expect(markup).toBe('')
    expect(mocks.detailCalls).toEqual([])
  })

  it('requests the detail for the opened summary id and shows header while loading', () => {
    const markup = renderSheet()

    expect(mocks.detailCalls).toEqual([{ id: summary.id, enabled: true }])
    expect(mocks.retryCalls).toHaveLength(1)
    expect(mocks.retryCalls[0]?.scope).toBe(summary.id)
    expect(markup).toContain('编辑域名')
    expect(markup).toContain('成功')
    expect(markup).toContain(`dateTime="${summary.occurred_at}"`)
    expect(markup).toContain('role="status" aria-busy="true"')
    expect(markup).toContain('sr-only">加载中…</p>')
    expect(markup).not.toContain('操作详情加载失败。')
    expect(markup).not.toContain('暂无备注')
  })

  it('keeps showing the skeleton while an automatic error retry is still pending', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.retryState = { showError: false, retrying: true, retry: vi.fn() }

    const markup = renderSheet()

    expect(markup).toContain('加载中…')
    expect(markup).not.toContain('操作详情加载失败。')
    expect(mocks.errorProps).toBeUndefined()
  })

  it('ignores detail data whose id does not match the open summary', () => {
    mocks.query.data = makeOperationLogDetail({ id: 999, object_name: 'stale.example' })
    mocks.query.isSuccess = true

    const markup = renderSheet()

    expect(markup).toContain('加载中…')
    expect(markup).not.toContain('stale.example')
  })
})

describe('OperationLogDetailSheet errors and expiry', () => {
  it('shows a friendly expired notice without retry for 404 or invalid id errors', () => {
    for (const error of [new ApiError(404, 'not_found'), new ApiError(400, 'invalid_id')]) {
      mocks.detailCalls = []
      mocks.errorProps = undefined
      mocks.query.isError = true
      mocks.query.isSuccess = false
      mocks.query.data = undefined
      mocks.retryState = { showError: true, retrying: false, retry: vi.fn() }
      // 直接让当前渲染看到错误对象。
      Object.assign(mocks.query, { error })
      const markup = renderSheet()

      expect(markup).toContain('操作记录不存在或已过期')
      expect(markup).toContain('该操作记录可能已超过 30 天保留期，无法再查看。')
      expect(markup).not.toContain('重试')
      expect(markup).not.toContain('操作详情加载失败。')
      expect(markup).not.toContain('not_found')
      expect(markup).not.toContain('invalid_id')
      expect(mocks.errorProps).toBeUndefined()
    }
  })

  it('shows a retryable error block for network/server failures and calls retry', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    Object.assign(mocks.query, { error: new ApiError(500, 'internal_error') })
    mocks.retryState = { showError: true, retrying: true, retry: vi.fn() }

    const markup = renderSheet()

    expect(markup).toContain('操作详情加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(markup).toContain('重试')
    expect(markup).not.toContain('internal_error')
    expect(markup).not.toContain('操作记录不存在或已过期')
    expect(mocks.errorProps).toMatchObject({
      title: '操作详情加载失败。',
      description: '请检查网络后重试。',
      retrying: true,
    })
    mocks.errorProps?.onRetry?.()
    expect(mocks.retryState.retry).toHaveBeenCalledTimes(1)
  })
})

describe('OperationLogDetailSheet content', () => {
  it('shows full local/UTC time, module, action, result, reason, object and whitelist changed fields', () => {
    showDetail({
      result: 'failure',
      reason_code: 'duplicate_name',
      changed_fields: ['name', 'expires_on', 'notes', 'unknown_raw_field', 'is_active:enabled'],
    })
    const time = describeOperationLogTime('2026-12-25T12:00:00.000Z', SHANGHAI)

    const markup = renderSheet()

    expect(markup).toContain('操作时间')
    expect(markup).toContain(time.local)
    expect(time.local).toBe('2026-12-25 20:00:00')
    expect(markup).toContain(`时区 ${time.timezone}`)
    expect(time.timezone).toBe('UTC+08:00')
    expect(markup).toContain(`UTC ${time.utc}`)
    expect(time.utc).toBe('2026-12-25 12:00:00')
    expect(markup).toContain('所属模块')
    expect(markup).toContain('域名')
    expect(markup).toContain('编辑域名')
    expect(markup).toContain('失败')
    expect(markup).toContain('原因')
    expect(markup).toContain('名称重复')
    expect(markup).toContain('example.com')
    expect(markup).toContain('#12')
    expect(markup).toContain('变更字段')
    expect(markup).toContain('域名名称')
    expect(markup).toContain('到期日期')
    expect(markup).toContain('备注')
    expect(markup).not.toContain('unknown_raw_field')
    expect(markup).not.toContain('is_active:enabled')
    expect(markup).not.toContain('duplicate_name')
  })

  it('shows historical DST offsets, fixed offsets and no fallback when system time zone is missing', () => {
    showDetail({ occurred_at: '2026-11-01T06:30:00.000Z' })
    const fall = renderSheet(
      makeOperationLogSummary({ occurred_at: '2026-11-01T06:30:00.000Z' }),
      NEW_YORK,
    )
    expect(fall).toContain('2026-11-01 01:30:00')
    expect(fall).toContain('时区 UTC-05:00')
    expect(fall).toContain('UTC 2026-11-01 06:30:00')

    const fixedZero = renderSheet(
      makeOperationLogSummary({ occurred_at: '2026-11-01T06:30:00.000Z' }),
      { kind: 'fixed-offset', offsetMinutes: 0 },
    )
    expect(fixedZero).toContain('2026-11-01 06:30:00')
    expect(fixedZero).toContain('时区 UTC+00:00')
    expect(fixedZero).toContain('UTC 2026-11-01 06:30:00')

    const fixedHalfHour = renderSheet(
      makeOperationLogSummary({ occurred_at: '2026-11-01T06:30:00.000Z' }),
      { kind: 'fixed-offset', offsetMinutes: 330 },
    )
    expect(fixedHalfHour).toContain('2026-11-01 12:00:00')
    expect(fixedHalfHour).toContain('时区 UTC+05:30')
    expect(fixedHalfHour).toContain('UTC 2026-11-01 06:30:00')

    const missing = renderSheet(
      makeOperationLogSummary({ occurred_at: '2026-11-01T06:30:00.000Z' }),
      null,
    )
    expect(missing).toContain('时区 —')
    expect(missing).not.toContain('2026-11-01 01:30:00')
    expect(missing).not.toContain('时区 UTC')
    expect(missing).toContain('UTC 2026-11-01 06:30:00')
  })

  it('updates the open summary header and time row when the system time zone switches', () => {
    const log = makeOperationLogSummary({ occurred_at: '2026-12-25T12:00:00.000Z' })
    showDetail({ occurred_at: '2026-12-25T12:00:00.000Z' })

    const shanghai = renderSheet(log, SHANGHAI)
    expect(shanghai.match(/2026-12-25 20:00:00/g)).toHaveLength(2)
    expect(shanghai).toContain('时区 UTC+08:00')
    expect(shanghai).toContain('UTC 2026-12-25 12:00:00')

    const newYork = renderSheet(log, NEW_YORK)
    expect(newYork).not.toContain('2026-12-25 20:00:00')
    expect(newYork.match(/2026-12-25 07:00:00/g)).toHaveLength(2)
    expect(newYork).toContain('时区 UTC-05:00')
    expect(newYork).toContain('UTC 2026-12-25 12:00:00')
  })

  it('describes toggle direction from markers and keeps legacy toggle neutral', () => {
    const renderToggle = (changed_fields: string[]) => {
      showDetail({
        module: 'sites',
        action: 'toggle_active',
        changed_fields,
        object_id: 3,
        object_name: 'Home NAS',
      })
      return renderSheet(makeOperationLogSummary({ module: 'sites', action: 'toggle_active' }))
    }

    expect(renderToggle(['is_active', 'is_active:enabled'])).toContain('启用站点')
    expect(renderToggle(['is_active:disabled'])).toContain('停用站点')
    const legacy = renderToggle(['is_active'])
    expect(legacy).toContain('切换站点启用状态')
    expect(legacy).not.toContain('is_active')
  })

  it('uses account ids only and never leaks names or raw field keys', () => {
    showDetail({
      module: 'accounts',
      action: 'update',
      object_id: 42,
      object_name: 'secret@example.com',
      changed_fields: ['identifier', 'email', 'password_location', 'notes'],
      targets: null,
    })

    const markup = renderSheet(
      makeOperationLogSummary({ module: 'accounts', action: 'update', object_id: 42 }),
    )

    expect(markup).toContain('编辑账号')
    expect(markup).toContain('#42')
    expect(markup).not.toContain('secret@example.com')
    expect(markup).toContain('登录账号')
    expect(markup).toContain('绑定邮箱')
    expect(markup).toContain('密码库位置')
    expect(markup).toContain('备注')
    expect(markup).not.toContain('identifier')
    expect(markup).not.toContain('email')
    expect(markup).not.toContain('password_location')
  })

  it('shows system events without an object and renders dashes for missing device data', () => {
    showDetail({
      module: 'auth',
      action: 'login',
      object_id: null,
      object_name: null,
      changed_fields: [],
      device_type: null,
      browser: null,
      browser_version: null,
      os: null,
      os_version: null,
      client_ip: null,
    })

    const markup = renderSheet(
      makeOperationLogSummary({ module: 'auth', action: 'login', client_ip: null }),
    )

    expect(markup).toContain('登录')
    expect(markup).toContain('系统')
    expect(markup).toContain('设备类型')
    expect(markup).toContain('浏览器')
    expect(markup).toContain('操作系统')
    expect(markup).toContain('IP地址')
    expect(markup.match(/>—<\/span>/g)?.length).toBeGreaterThanOrEqual(5)
    expect(markup).not.toContain('复制 IP 地址')
    expect(markup).not.toContain('Chrome')
    expect(markup).not.toContain('macOS')
  })

  it('renders recognizable device labels and copies the full IPv6 address', () => {
    const ipv6 = '2001:db8:85a3::8a2e:370:7334'
    showDetail({
      device_type: 'mobile',
      browser: 'safari',
      browser_version: '18.2',
      os: 'ios',
      os_version: '18.1',
      client_ip: ipv6,
    })

    const markup = renderSheet()

    expect(markup).toContain('手机')
    expect(markup).toContain('Safari 18.2')
    expect(markup).toContain('iOS 18.1')
    expect(markup).toContain(ipv6)
    expect(markup).toContain(`aria-label="复制 IP 地址 ${ipv6}"`)
    expect(markup).toContain('break-all')
  })

  it('has no notes, edit, delete or create-from footer controls', () => {
    showDetail()

    const markup = renderSheet()

    expect(markup).not.toContain('暂无备注')
    expect(markup).not.toContain('以此新建')
    expect(markup).not.toContain('>删除<')
    expect(markup).not.toContain('<footer')
    expect(markup).toContain('data-stub="sheet"')
    expect(markup).toContain('w-full')
    expect(markup).toContain('sm:max-w-md')
    expect(markup).toContain('overflow-y-auto')
  })
})

describe('OperationLogDetailSheet target snapshots', () => {
  it('lists batch delete targets in snapshot order with counts', () => {
    const targets: OperationLogTarget[] = [
      { type: 'domain', id: 9, name: 'zeta.example' },
      { type: 'domain', id: 2, name: 'alpha.example' },
      { type: 'domain', id: 5, name: 'mid.example' },
    ]
    showDetail({
      action: 'batch_delete',
      object_id: null,
      object_name: null,
      changed_fields: [],
      target_count: 3,
      targets,
    })

    const markup = renderSheet(makeOperationLogSummary({ action: 'batch_delete' }))

    expect(markup).toContain('批量删除域名')
    expect(markup).toContain('批量删除目标')
    expect(markup).toContain('共 3 项')
    expect(markup).toContain('aria-label="批量删除目标明细"')
    const order = ['zeta.example', 'alpha.example', 'mid.example'].map((name) =>
      markup.indexOf(`>${name}</span>`),
    )
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(markup).toContain('data-operation-log-target="9"')
    expect(markup).not.toContain('aria-label="批量删除目标分页"')
  })

  it('keeps partial set_accounts changes with an explicit confirmed-part note', () => {
    showDetail({
      module: 'sites',
      action: 'set_accounts',
      result: 'partial',
      target_count: 2,
      targets: [
        { type: 'account', id: 4, change: 'added' },
        { type: 'account', id: 2, change: 'removed' },
      ],
    })

    const markup = renderSheet(
      makeOperationLogSummary({ module: 'sites', action: 'set_accounts', result: 'partial' }),
    )

    expect(markup).toContain('修改站点账号')
    expect(markup).toContain('账号名单变更')
    expect(markup).toContain('部分完成，以下为已确认生效的变更。')
    expect(markup).toContain('>新增<')
    expect(markup).toContain('>移除<')
    const addedAt = markup.indexOf('data-operation-log-target="4"')
    const removedAt = markup.indexOf('data-operation-log-target="2"')
    expect(addedAt).toBeGreaterThan(-1)
    expect(removedAt).toBeGreaterThan(addedAt)
    expect(markup).not.toContain('详细异常')
  })

  it('marks null targets as unavailable instead of guessing changes', () => {
    showDetail({
      module: 'sites',
      action: 'set_accounts',
      result: 'partial',
      target_count: 2,
      targets: null,
    })
    const partialUnavailable = renderSheet(
      makeOperationLogSummary({ module: 'sites', action: 'set_accounts', result: 'partial' }),
    )

    expect(partialUnavailable).toContain('部分完成，具体变更明细不可用。')
    expect(partialUnavailable).toContain('明细不可用')
    expect(partialUnavailable).not.toContain('已确认生效')
    expect(partialUnavailable).not.toContain('>新增<')
    expect(partialUnavailable).not.toContain('>移除<')

    showDetail({
      module: 'sites',
      action: 'set_accounts',
      result: 'success',
      target_count: null,
      targets: null,
    })
    const successUnavailable = renderSheet(
      makeOperationLogSummary({ module: 'sites', action: 'set_accounts' }),
    )
    expect(successUnavailable).toContain('账号名单变更')
    expect(successUnavailable).toContain('明细不可用')
    expect(successUnavailable).not.toContain('部分完成，')
  })

  it('renders account site associations with counts and unavailable states', () => {
    showDetail({
      module: 'accounts',
      action: 'update',
      object_id: 8,
      changed_fields: ['site_ids'],
      target_count: 2,
      targets: [
        { type: 'site', id: 6, change: 'added' },
        { type: 'site', id: 1, change: 'removed' },
      ],
    })
    const markup = renderSheet(
      makeOperationLogSummary({ module: 'accounts', action: 'update', object_id: 8 }),
    )

    expect(markup).toContain('关联站点 2 项')
    expect(markup).toContain('关联站点变更')
    expect(markup).toContain('新增')
    expect(markup).toContain('移除')
    expect(markup).toContain('站点')
    expect(markup).toContain('#6')
    expect(markup).toContain('#1')

    showDetail({
      module: 'accounts',
      action: 'update',
      object_id: 8,
      changed_fields: ['site_ids'],
      target_count: null,
      targets: null,
    })
    const unavailable = renderSheet(
      makeOperationLogSummary({ module: 'accounts', action: 'update', object_id: 8 }),
    )
    expect(unavailable).toContain('关联站点明细不可用')
    expect(unavailable).toContain('明细不可用')
    expect(unavailable).not.toContain('>新增<')
  })

  it('paginates large target snapshots at 50 items per page without losing order', () => {
    const targets: OperationLogTarget[] = Array.from({ length: 2003 }, (_, index) => ({
      type: 'domain' as const,
      id: index + 1,
      name: `domain-${String(index + 1).padStart(4, '0')}.example`,
    }))
    showDetail({
      action: 'batch_delete',
      object_id: null,
      object_name: null,
      changed_fields: [],
      target_count: 2003,
      targets,
    })

    const markup = renderSheet(makeOperationLogSummary({ action: 'batch_delete' }))

    expect(markup.match(/data-operation-log-target=/g)).toHaveLength(50)
    expect(markup).toContain('domain-0001.example')
    expect(markup).toContain('domain-0050.example')
    expect(markup).not.toContain('domain-0051.example')
    expect(markup).toContain('aria-label="批量删除目标分页"')
    expect(markup).toContain('第 1 / 41 页')
    expect(markup).toContain('共 2003 条')
  })

  it('shows an empty snapshot note when the target list is explicitly empty', () => {
    showDetail({
      module: 'sites',
      action: 'set_accounts',
      target_count: 0,
      targets: [],
    })

    const markup = renderSheet(makeOperationLogSummary({ module: 'sites', action: 'set_accounts' }))

    expect(markup).toContain('账号名单变更')
    expect(markup).toContain('暂无明细')
    expect(markup).not.toContain('明细不可用')
  })
})
