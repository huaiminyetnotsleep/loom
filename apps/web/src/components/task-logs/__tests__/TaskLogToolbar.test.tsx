import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { TaskLogToolbar } from '../TaskLogToolbar'

interface CapturedSelect {
  value?: string
  onValueChange?: (value: string) => void
}

interface CapturedFilterSelect {
  options?: readonly { value: string; label: string }[]
  value?: string
  onValueChange?: (value: string) => void
  placeholder?: string
  ariaLabel?: string
}

interface CapturedChip {
  key: string
  label: string
  value: string
  onRemove: () => void
}

const mocks = vi.hoisted(() => ({
  selects: [] as CapturedSelect[],
  filterSelects: [] as CapturedFilterSelect[],
  chips: [] as CapturedChip[],
  clearAll: undefined as (() => void) | undefined,
  popover: undefined as { title?: string; activeCount: number; onReset?: () => void } | undefined,
}))

vi.mock('@/components/ui/select', () => ({
  Select: (props: {
    value?: string
    onValueChange?: (value: string) => void
    children?: ReactNode
  }) => {
    mocks.selects.push({ value: props.value, onValueChange: props.onValueChange })
    return (
      <div data-stub="select" data-value={props.value}>
        {props.children}
      </div>
    )
  },
  SelectTrigger: (props: { children?: ReactNode; className?: string; 'aria-label'?: string }) => (
    <button type="button" aria-label={props['aria-label']} className={props.className}>
      {props.children}
    </button>
  ),
  SelectValue: (props: { children?: ReactNode }) => <span>{props.children}</span>,
  SelectContent: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  SelectItem: (props: { children?: ReactNode; value?: string }) => (
    <div data-select-item={props.value}>{props.children}</div>
  ),
}))

vi.mock('@/components/shared/FilterableSelect', () => ({
  FilterableSelect: (props: CapturedFilterSelect) => {
    mocks.filterSelects.push(props)
    return (
      <button
        type="button"
        data-stub="filterable-select"
        aria-label={props.ariaLabel}
        data-value={props.value}
      >
        {props.placeholder}
      </button>
    )
  },
}))

vi.mock('@/components/shared/ListFilterChips', () => ({
  ListFilterChips: (props: { chips: readonly CapturedChip[]; onClearAll?: () => void }) => {
    mocks.chips = [...props.chips]
    mocks.clearAll = props.onClearAll
    if (props.chips.length === 0) return null
    return (
      <div data-stub="chips">
        {props.chips.map((chip) => (
          <span key={chip.key} data-chip-key={chip.key}>
            {chip.label}:{chip.value}
          </span>
        ))}
      </div>
    )
  },
}))

vi.mock('@/components/shared/ListFilterPopover', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shared/ListFilterPopover')>()
  const Actual = actual.ListFilterPopover
  return {
    ...actual,
    ListFilterPopover: (props: Parameters<typeof actual.ListFilterPopover>[0]) => {
      mocks.popover = {
        title: props.title,
        activeCount: props.activeCount,
        onReset: props.onReset,
      }
      return <Actual {...props} />
    },
  }
})

vi.mock('@/components/ui/popover', () => ({
  Popover: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  PopoverTrigger: (props: { children?: ReactNode }) => <>{props.children}</>,
  PopoverContent: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}))

function defaultProps() {
  return {
    range: '7d' as const,
    onRangeChange: vi.fn(),
    type: null,
    onTypeChange: vi.fn(),
    trigger: null,
    onTriggerChange: vi.fn(),
    result: 'all' as const,
    onResultChange: vi.fn(),
    onResetFilters: vi.fn(),
    onRefresh: vi.fn(),
    refreshing: false,
  }
}

beforeEach(() => {
  mocks.selects = []
  mocks.filterSelects = []
  mocks.chips = []
  mocks.clearAll = undefined
  mocks.popover = undefined
})

describe('TaskLogToolbar', () => {
  it('renders all result tabs, range options, filter labels, refresh and future action slot', () => {
    const props = defaultProps()
    const markup = renderToStaticMarkup(
      <TaskLogToolbar {...props} actions={<button type="button">手动触发</button>} />,
    )

    for (const label of [
      '全部',
      '执行中',
      '成功',
      '无待办',
      '已跳过',
      '部分失败或未完成',
      '失败',
      '结果未知',
      '最近 7 天',
      '刷新',
      '手动触发',
      '任务类型',
      '来源',
      '全部任务类型',
      '全部来源',
    ]) {
      expect(markup).toContain(label)
    }
    expect(markup).toContain('aria-label="结果筛选"')
    expect(markup).toContain('aria-label="刷新任务日志"')
    expect(markup).not.toContain('aria-disabled="true"')
    expect(markup).not.toContain('Search')
    expect(markup).not.toContain('搜索')
    expect(mocks.chips).toHaveLength(0)
    expect(mocks.selects[0]?.value).toBe('7d')
    expect(mocks.filterSelects).toHaveLength(2)
    expect(mocks.filterSelects[0]).toMatchObject({
      value: 'all',
      placeholder: '全部任务类型',
      ariaLabel: '任务类型筛选',
    })
    expect(mocks.filterSelects[0]?.options?.map((option) => option.label)).toEqual([
      '全部任务类型',
      '通知任务',
      '数据清理',
      '测试通知',
      '域名到期提醒',
    ])
    expect(mocks.filterSelects[1]?.options?.map((option) => option.label)).toEqual([
      '全部来源',
      '定时',
      '手动',
      '服务启动',
    ])
  })

  it('wires range, result and filter callbacks and builds removable chips for every active condition', () => {
    const props = defaultProps()
    const onResetFilters = vi.fn()
    const markup = renderToStaticMarkup(
      <TaskLogToolbar
        {...props}
        range="30d"
        type="manual_domain_expiry_reminder"
        trigger="manual"
        result="partial"
        onResetFilters={onResetFilters}
      />,
    )

    expect(markup).toContain('最近 30 天')
    expect(mocks.selects[0]?.value).toBe('30d')
    expect(mocks.filterSelects[0]?.value).toBe('manual_domain_expiry_reminder')
    expect(mocks.filterSelects[1]?.value).toBe('manual')
    expect(mocks.chips.map((chip) => [chip.key, chip.label, chip.value])).toEqual([
      ['range', '时间范围', '最近 30 天'],
      ['type', '任务类型', '域名到期提醒'],
      ['trigger', '来源', '手动'],
      ['result', '结果', '部分失败或未完成'],
    ])
    expect(mocks.popover?.activeCount).toBe(4)

    mocks.selects[0]?.onValueChange?.('today')
    expect(props.onRangeChange).toHaveBeenCalledWith('today')
    mocks.selects[0]?.onValueChange?.('bogus')
    expect(props.onRangeChange).toHaveBeenCalledTimes(1)

    const onTypeChange = vi.fn()
    const onTriggerChange = vi.fn()
    const markupWithSpecificCallbacks = renderToStaticMarkup(
      <TaskLogToolbar {...props} onTypeChange={onTypeChange} onTriggerChange={onTriggerChange} />,
    )
    expect(markupWithSpecificCallbacks).toContain('全部任务类型')
    const latestTypeSelect = mocks.filterSelects.at(-2)
    const latestTriggerSelect = mocks.filterSelects.at(-1)
    latestTypeSelect?.onValueChange?.('cleanup')
    expect(onTypeChange).toHaveBeenCalledWith('cleanup')
    latestTypeSelect?.onValueChange?.('all')
    expect(onTypeChange).toHaveBeenCalledWith(null)
    latestTypeSelect?.onValueChange?.('bogus')
    expect(onTypeChange).toHaveBeenCalledTimes(2)
    latestTriggerSelect?.onValueChange?.('startup')
    expect(onTriggerChange).toHaveBeenCalledWith('startup')
    latestTriggerSelect?.onValueChange?.('all')
    expect(onTriggerChange).toHaveBeenCalledWith(null)
    latestTriggerSelect?.onValueChange?.('bogus')
    expect(onTriggerChange).toHaveBeenCalledTimes(2)

    // Render active state with fresh handlers to inspect chip callbacks and reset controls.
    const activeProps = defaultProps()
    const activeMarkup = renderToStaticMarkup(
      <TaskLogToolbar
        {...activeProps}
        range="30d"
        type="manual_domain_expiry_reminder"
        trigger="manual"
        result="partial"
        onResetFilters={onResetFilters}
      />,
    )
    expect(activeMarkup).toContain('data-chip-key="range"')
    const chipByKey = new Map(mocks.chips.map((chip) => [chip.key, chip]))
    chipByKey.get('range')?.onRemove()
    expect(activeProps.onRangeChange).toHaveBeenCalledWith('7d')
    chipByKey.get('type')?.onRemove()
    expect(activeProps.onTypeChange).toHaveBeenCalledWith(null)
    chipByKey.get('trigger')?.onRemove()
    expect(activeProps.onTriggerChange).toHaveBeenCalledWith(null)
    chipByKey.get('result')?.onRemove()
    expect(activeProps.onResultChange).toHaveBeenCalledWith('all')
    mocks.clearAll?.()
    expect(onResetFilters).toHaveBeenCalledTimes(1)
    mocks.popover?.onReset?.()
    expect(onResetFilters).toHaveBeenCalledTimes(2)
  })

  it('marks the refresh button semantically disabled and busy while refreshing without native disabled', () => {
    const markup = renderToStaticMarkup(<TaskLogToolbar {...defaultProps()} refreshing />)
    expect(markup).toContain('aria-label="刷新任务日志"')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toMatch(/<button[^>]*aria-label="刷新任务日志"[^>]*disabled=""/)
  })
})
