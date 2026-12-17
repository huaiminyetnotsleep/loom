import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteRow } from '@/api'
import { AccountSitePicker } from '../AccountSitePicker'

const mocks = vi.hoisted(() => ({
  useSiteAllSites: vi.fn(),
  filterProps: undefined as Record<string, unknown> | undefined,
  errorRowProps: undefined as Record<string, unknown> | undefined,
}))

vi.mock('@/components/sites/use-site-all', () => ({
  useSiteAllSites: mocks.useSiteAllSites,
}))

// 可筛选下拉的选项挂在打开后的浮层里，静态标记看不到；替身记录 props 供
// 断言取值、占位、disabled 与 aria 属性，并直接驱动 onValueChange。
vi.mock('@/components/shared/FilterableSelect', () => ({
  FilterableSelect: (props: Record<string, unknown>) => {
    mocks.filterProps = props
    return <div data-stub="filterable-select" />
  },
}))

vi.mock('@/components/shared/ListQueryErrorRow', () => ({
  ListQueryErrorRow: (props: { message?: string } & Record<string, unknown>) => {
    mocks.errorRowProps = props
    return <div data-stub="list-query-error-row">{props.message}</div>
  },
}))

const sites: SiteRow[] = [
  {
    id: 11,
    name: 'alpha',
    url: 'https://alpha.example',
    category: null,
    icon_url: null,
    notes: null,
    is_active: true,
  },
  {
    id: 4,
    name: 'beta',
    url: 'https://beta.example',
    category: null,
    icon_url: null,
    notes: null,
    is_active: false,
  },
  {
    id: 7,
    name: 'gamma',
    url: 'https://gamma.example',
    category: null,
    icon_url: null,
    notes: null,
    is_active: true,
  },
]

interface QueryResult {
  data?: { sites: SiteRow[]; total: number }
  isPending?: boolean
  isSuccess?: boolean
  isError?: boolean
  refetch?: ReturnType<typeof vi.fn>
}

function mockQuery(result: QueryResult = {}) {
  mocks.useSiteAllSites.mockReturnValue({
    data: undefined,
    isPending: false,
    isSuccess: false,
    isError: false,
    refetch: vi.fn().mockResolvedValue(undefined),
    ...result,
  })
}

function renderPicker(
  siteIds: number[] = [],
  overrides: {
    open?: boolean
    busy?: boolean
    onAdd?: ReturnType<typeof vi.fn>
    onRemove?: ReturnType<typeof vi.fn>
  } = {},
) {
  const onAdd = overrides.onAdd ?? vi.fn()
  const onRemove = overrides.onRemove ?? vi.fn()
  const markup = renderToStaticMarkup(
    <AccountSitePicker
      siteIds={siteIds}
      open={overrides.open ?? true}
      busy={overrides.busy}
      onAdd={onAdd}
      onRemove={onRemove}
    />,
  )
  return { markup, onAdd, onRemove }
}

beforeEach(() => {
  mocks.useSiteAllSites.mockReset()
  mocks.filterProps = undefined
  mocks.errorRowProps = undefined
})

describe('AccountSitePicker query', () => {
  it('fetches the full site table only while the dialog is open', () => {
    mockQuery({ data: { sites, total: 3 } })
    renderPicker()

    expect(mocks.useSiteAllSites).toHaveBeenCalledWith({ filters: {}, enabled: true })

    renderPicker([], { open: false })
    expect(mocks.useSiteAllSites).toHaveBeenLastCalledWith({ filters: {}, enabled: false })
  })
})

describe('AccountSitePicker options', () => {
  it('lists only unselected and active sites by their id strings', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    renderPicker([11])

    expect(mocks.filterProps?.options).toEqual([{ value: '7', label: 'gamma' }])
  })

  it('stays unselected so the trigger returns to the placeholder after a pick', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const { onAdd } = renderPicker()

    // 受控值恒为 null：选完触发器自动回到占位状态。
    expect(mocks.filterProps?.value).toBeNull()

    const onValueChange = mocks.filterProps?.onValueChange as (value: string) => void
    onValueChange('7')
    expect(onAdd).toHaveBeenCalledWith(7)
    expect(mocks.filterProps?.value).toBeNull()

    // 非编号取值（「全部」等）不会进入添加流程。
    onValueChange('all')
    expect(onAdd).toHaveBeenCalledTimes(1)
  })

  it('keeps the trigger enabled with the add placeholder when addable sites exist', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const { markup } = renderPicker()

    expect(mocks.filterProps?.disabled).toBeFalsy()
    expect(mocks.filterProps?.ariaLabel).toBe('添加站点')
    expect(mocks.filterProps?.placeholder).toBe('添加站点')
    expect(markup).toContain('所属站点')
  })

  it('disables the trigger while the site table is loading', () => {
    mockQuery({ isPending: true })

    expect(renderPicker().markup).toContain('data-stub="filterable-select"')
    expect(mocks.filterProps?.disabled).toBe(true)
  })

  it('disables the trigger and hints the cap once 100 sites are selected', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const ids = Array.from({ length: 100 }, (_, index) => index + 1)
    const { markup } = renderPicker(ids)

    expect(mocks.filterProps?.disabled).toBe(true)
    expect(markup).toContain('最多 100 个站点')
    expect(mocks.filterProps?.ariaDescribedBy).toBe('account-form-sites-max')
  })

  it('disables the trigger with a dedicated placeholder when no sites exist', () => {
    mockQuery({ data: { sites: [], total: 0 }, isSuccess: true })
    renderPicker()

    expect(mocks.filterProps?.disabled).toBe(true)
    expect(mocks.filterProps?.placeholder).toBe('还没有站点')
    expect(mocks.filterProps?.options).toEqual([])
  })

  it('disables the trigger when every active site is already selected', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    renderPicker([11, 7])

    expect(mocks.filterProps?.disabled).toBe(true)
    // 启用站点被选满但还没到上限：占位说明原因，不再写「添加站点」。
    expect(mocks.filterProps?.placeholder).toBe('站点都已选中')
  })

  it('keeps the add placeholder once the 100-site cap is reached', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const ids = Array.from({ length: 100 }, (_, index) => index + 1)
    renderPicker(ids)

    // 到达上限时占位文案不变：原因由「最多 100 个站点」的提示说明。
    expect(mocks.filterProps?.placeholder).toBe('添加站点')
  })
})

describe('AccountSitePicker chips', () => {
  it('renders selected sites as removable chips in selection order', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const { markup } = renderPicker([7, 11])

    expect(markup.indexOf('gamma')).toBeLessThan(markup.indexOf('alpha'))
    expect(markup).toContain('aria-label="移除站点 gamma"')
    expect(markup).toContain('aria-label="移除站点 alpha"')
    // 已选站点都是启用的：不出现停用标注。
    expect(markup).not.toContain('已停用')
    // 未选中的站点不出现小块。
    expect(markup).not.toContain('aria-label="移除站点 beta"')
  })

  it('marks selected but deactivated sites without changing their remove label', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const { markup } = renderPicker([4])

    expect(markup).toContain('beta')
    expect(markup).toContain('已停用')
    expect(markup).toContain('aria-label="移除站点 beta"')
  })

  it('falls back to the id label for a selected site missing from the table', () => {
    mockQuery({ data: { sites: [], total: 0 }, isSuccess: true })
    const { markup } = renderPicker([42])

    expect(markup).toContain('站点 #42')
    expect(markup).toContain('aria-label="移除站点 站点 #42"')
  })
})

describe('AccountSitePicker failure', () => {
  it('shows the error row and retries the site table query', () => {
    const refetch = vi.fn().mockResolvedValue(undefined)
    mockQuery({ isError: true, refetch })
    const { markup } = renderPicker()

    expect(markup).toContain('站点列表加载失败。')
    expect(mocks.errorRowProps?.onRetry).toBeDefined()
    expect(mocks.errorRowProps?.className).toBeUndefined()

    // 重试入口透传 refetch：点击即重新拉取整表站点。
    ;(mocks.errorRowProps?.onRetry as () => void)()
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})

describe('AccountSitePicker busy', () => {
  it('intercepts selection changes while busy and disables the selecting trigger', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const onAdd = vi.fn()
    renderPicker([], { busy: true, onAdd })

    expect(mocks.filterProps?.disabled).toBe(true)
    const onValueChange = mocks.filterProps?.onValueChange as (value: string) => void
    onValueChange('7')
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('keeps remove buttons focusable and suppresses removals while busy', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const { markup } = renderPicker([7])

    expect(markup).toContain('aria-label="移除站点 gamma"')
    expect(markup).not.toContain('disabled=""')
    expect(renderPicker([7], { busy: true }).markup).toContain('aria-disabled="true"')
  })
})
