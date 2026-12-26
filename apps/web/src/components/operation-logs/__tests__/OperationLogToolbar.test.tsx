import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type {
  OperationLogAction,
  OperationLogModule,
  OperationLogRange,
} from '@loom/contracts/operation-logs'
import type { OperationLogResultFilter } from '../operation-log-list-query'
import { OperationLogToolbar } from '../OperationLogToolbar'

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
  className?: string
  contentClassName?: string
}

interface CapturedChip {
  key: string
  label: string
  value: string
  onRemove: () => void
}

interface CapturedSearchInputProps {
  id?: string
  type?: string
  value?: string
  maxLength?: number
  placeholder?: string
  className?: string
  onCompositionStart?: () => void
  onCompositionEnd?: () => void
}

const mocks = vi.hoisted(() => ({
  select: undefined as CapturedSelect | undefined,
  filterSelects: [] as CapturedFilterSelect[],
  chips: [] as CapturedChip[],
  clearAll: undefined as (() => void) | undefined,
  searchInput: undefined as CapturedSearchInputProps | undefined,
  filterPopover: undefined as
    | {
        title?: string
        activeCount: number
        onReset?: () => void
      }
    | undefined,
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: CapturedSearchInputProps) => {
    mocks.searchInput = props
    return (
      <input
        id={props.id}
        type={props.type}
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        className={props.className}
        onChange={() => undefined}
      />
    )
  },
}))

// Popover 在 SSR 下不展开，替身直接内联渲染内容以便验证模块/操作类型控件接线。
vi.mock('@/components/ui/popover', () => ({
  Popover: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  PopoverTrigger: (props: { children?: ReactNode }) => <>{props.children}</>,
  PopoverContent: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}))

// Select 依赖 Radix Portal；捕获受控值与回调并保留选项文案。
vi.mock('@/components/ui/select', () => ({
  Select: (props: {
    value?: string
    onValueChange?: (value: string) => void
    children?: ReactNode
  }) => {
    mocks.select = { value: props.value, onValueChange: props.onValueChange }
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

// Chips 的移除与清除回调由工具栏生成，捕获后直接调用验证恢复默认值。
vi.mock('@/components/shared/ListFilterChips', () => ({
  ListFilterChips: (props: { chips: readonly CapturedChip[]; onClearAll?: () => void }) => {
    mocks.chips = [...props.chips]
    mocks.clearAll = props.onClearAll
    if (props.chips.length === 0) return null
    return (
      <div data-stub="chips">
        {props.chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            data-chip-key={chip.key}
            aria-label={`移除${chip.label}筛选`}
          >
            {chip.value}
          </button>
        ))}
        {props.onClearAll && (
          <button type="button" data-clear-all="">
            清除筛选
          </button>
        )}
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
      mocks.filterPopover = {
        title: props.title,
        activeCount: props.activeCount,
        onReset: props.onReset,
      }
      return <Actual {...props} />
    },
  }
})

const handlers = {
  searchInput: '',
  onSearchChange: vi.fn(),
  onSearchCompositionChange: vi.fn(),
  range: '7d' as OperationLogRange,
  onRangeChange: vi.fn(),
  result: 'all' as OperationLogResultFilter,
  onResultChange: vi.fn(),
  module: null as OperationLogModule | null,
  onModuleChange: vi.fn(),
  action: null as OperationLogAction | null,
  onActionChange: vi.fn(),
  onResetFilters: vi.fn(),
}

function renderToolbar(overrides: Partial<typeof handlers> = {}) {
  mocks.select = undefined
  mocks.filterSelects = []
  mocks.chips = []
  mocks.clearAll = undefined
  mocks.searchInput = undefined
  mocks.filterPopover = undefined
  return renderToStaticMarkup(<OperationLogToolbar {...handlers} {...overrides} />)
}

beforeEach(() => {
  handlers.searchInput = ''
  handlers.range = '7d'
  handlers.result = 'all'
  handlers.module = null
  handlers.action = null
  for (const handler of Object.values(handlers)) {
    if (typeof handler === 'function') handler.mockClear()
  }
})

describe('OperationLogToolbar', () => {
  it('shows all four result tabs including the separately selectable partial result', () => {
    const markup = renderToolbar()

    expect(markup).toContain('aria-label="结果筛选"')
    expect(markup).toMatch(/aria-pressed="true"[^>]*>全部<\/button>/)
    expect(markup).toMatch(/aria-pressed="false"[^>]*>成功<\/button>/)
    expect(markup).toMatch(/aria-pressed="false"[^>]*>失败<\/button>/)
    expect(markup).toMatch(/aria-pressed="false"[^>]*>部分完成<\/button>/)
    expect(markup).not.toContain('aria-label="已生效筛选"')
  })

  it('marks partial as selected when it is the active result filter', () => {
    const markup = renderToolbar({ result: 'partial' })

    expect(markup).toMatch(/aria-pressed="true"[^>]*>部分完成<\/button>/)
    expect(markup).toMatch(/aria-pressed="false"[^>]*>全部<\/button>/)
  })

  it('wires the 253-character search box and default seven-day range dropdown', () => {
    const markup = renderToolbar()

    expect(markup).toContain('for="operation-log-search"')
    expect(markup).toContain('id="operation-log-search"')
    expect(markup).toContain('maxLength="253"')
    expect(markup).toContain('placeholder="搜索域名或站点名称"')
    expect(markup).toContain('搜索域名或站点名称</label>')
    // 窄屏让搜索框独占一行，避免占位文案被时间范围与筛选按钮挤压截断。
    expect(markup).toContain('max-sm:flex-wrap')
    expect(markup).toContain('max-sm:basis-full')
    expect(mocks.select?.value).toBe('7d')
    expect(markup).toContain('aria-label="时间范围"')
    expect(markup).toContain('最近 7 天')
    expect(markup).toContain('今天')
    expect(markup).toContain('最近 14 天')
    expect(markup).toContain('最近 30 天')
    expect(markup).toContain('w-32')
  })

  it('forwards composition boundaries from the search input to onSearchCompositionChange', () => {
    renderToolbar()

    mocks.searchInput?.onCompositionStart?.()
    expect(handlers.onSearchCompositionChange).toHaveBeenLastCalledWith(true)
    mocks.searchInput?.onCompositionEnd?.()
    expect(handlers.onSearchCompositionChange).toHaveBeenLastCalledWith(false)
  })

  it('forwards only valid range selections', () => {
    renderToolbar()

    mocks.select?.onValueChange?.('today')
    expect(handlers.onRangeChange).toHaveBeenCalledWith('today')
    mocks.select?.onValueChange?.('30d')
    expect(handlers.onRangeChange).toHaveBeenCalledWith('30d')
    mocks.select?.onValueChange?.('365d')
    expect(handlers.onRangeChange).toHaveBeenCalledTimes(2)
  })

  it('offers module and compatible action options inside the filter popover', () => {
    renderToolbar()

    expect(mocks.filterSelects.map((select) => select.ariaLabel)).toEqual([
      '模块筛选',
      '操作类型筛选',
    ])
    expect(mocks.filterSelects[0]).toMatchObject({
      value: 'all',
      placeholder: '全部模块',
      options: [
        { value: 'all', label: '全部模块' },
        { value: 'auth', label: '系统' },
        { value: 'domains', label: '域名' },
        { value: 'sites', label: '站点' },
        { value: 'accounts', label: '账号' },
      ],
    })
    expect(mocks.filterSelects[1]?.value).toBe('all')
    expect(mocks.filterSelects[1]?.placeholder).toBe('全部操作类型')
    expect(mocks.filterSelects[1]?.options?.[0]).toEqual({ value: 'all', label: '全部操作类型' })
    expect(mocks.filterSelects[1]?.options?.map((option) => option.value)).toContain('login')
  })

  it('limits action options to the selected module and keeps the selected action', () => {
    renderToolbar({ module: 'domains', action: 'update' })

    const actionSelect = mocks.filterSelects[1]
    expect(mocks.filterSelects[0]?.value).toBe('domains')
    expect(actionSelect?.value).toBe('update')
    const values = actionSelect?.options?.map((option) => option.value) ?? []
    expect(values).toContain('create')
    expect(values).toContain('update')
    expect(values).toContain('delete')
    expect(values).toContain('batch_delete')
    expect(values).not.toContain('login')
    expect(actionSelect?.options?.find((option) => option.value === 'update')?.label).toBe(
      '编辑域名',
    )
  })

  it('ignores unknown module/action values and maps the all sentinel back to null', () => {
    renderToolbar({ module: 'domains', action: 'update' })

    mocks.filterSelects[0]?.onValueChange?.('sites')
    expect(handlers.onModuleChange).toHaveBeenLastCalledWith('sites')
    mocks.filterSelects[0]?.onValueChange?.('all')
    expect(handlers.onModuleChange).toHaveBeenLastCalledWith(null)
    mocks.filterSelects[0]?.onValueChange?.('unknown')
    expect(handlers.onModuleChange).toHaveBeenCalledTimes(2)

    mocks.filterSelects[1]?.onValueChange?.('delete')
    expect(handlers.onActionChange).toHaveBeenLastCalledWith('delete')
    mocks.filterSelects[1]?.onValueChange?.('all')
    expect(handlers.onActionChange).toHaveBeenLastCalledWith(null)
    // 当前模块不允许的操作类型被视为无效，不触发回调。
    mocks.filterSelects[1]?.onValueChange?.('login')
    expect(handlers.onActionChange).toHaveBeenCalledTimes(2)
  })

  it('renders removable chips for every active condition and resets each one to its default', () => {
    const markup = renderToolbar({
      range: '30d',
      result: 'partial',
      module: 'accounts',
      action: 'update',
    })

    expect(markup).toContain('aria-label="筛选，4 项已生效"')
    expect(mocks.filterPopover).toMatchObject({ title: '筛选', activeCount: 4 })
    expect(mocks.chips.map((chip) => [chip.key, chip.label, chip.value])).toEqual([
      ['range', '时间范围', '最近 30 天'],
      ['result', '结果', '部分完成'],
      ['module', '模块', '账号'],
      ['action', '操作类型', '编辑账号'],
    ])
    expect(markup).toContain('aria-label="移除时间范围筛选"')
    expect(markup).toContain('aria-label="移除模块筛选"')

    const byKey = new Map(mocks.chips.map((chip) => [chip.key, chip.onRemove]))
    byKey.get('range')?.()
    expect(handlers.onRangeChange).toHaveBeenCalledWith('7d')
    byKey.get('result')?.()
    expect(handlers.onResultChange).toHaveBeenCalledWith('all')
    byKey.get('module')?.()
    expect(handlers.onModuleChange).toHaveBeenCalledWith(null)
    byKey.get('action')?.()
    expect(handlers.onActionChange).toHaveBeenCalledWith(null)
  })

  it('wires reset in the popover and clear-all chips to the full default reset', () => {
    renderToolbar({ range: 'today', result: 'success', module: 'sites' })

    mocks.filterPopover?.onReset?.()
    expect(handlers.onResetFilters).toHaveBeenCalledTimes(1)
    mocks.clearAll?.()
    expect(handlers.onResetFilters).toHaveBeenCalledTimes(2)
  })

  it('stays read-only: no create, export, clear-log, edit, delete or batch controls', () => {
    const markup = renderToolbar({ module: 'domains', action: 'delete' })

    for (const forbidden of ['新建', '导出', '清空', '多选', '编辑', '删除记录', '批量']) {
      expect(markup).not.toContain(forbidden)
    }
  })
})
