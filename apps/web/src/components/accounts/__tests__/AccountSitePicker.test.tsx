import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNT_SITES_MAX } from '@loom/contracts/accounts'
import type { SiteRow } from '@/api'
import { AccountSitePicker } from '../AccountSitePicker'
import type { AccountCreatedSite, AccountFixedSite } from '../AccountSitePicker'

const mocks = vi.hoisted(() => ({
  useSiteAllSites: vi.fn(),
  filterProps: undefined as Record<string, unknown> | undefined,
  errorStateProps: undefined as Record<string, unknown> | undefined,
  retryOverride: undefined as
    { retrying: boolean; showError: boolean; retry: () => void } | undefined,
  buttons: [] as Record<string, unknown>[],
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

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: { variant?: string; title?: string } & Record<string, unknown>) => {
    mocks.errorStateProps = props
    return (
      <div role="alert" data-stub="query-error-state" data-variant={props.variant}>
        {props.title}
      </div>
    )
  },
}))

vi.mock('@/components/shared/use-query-retry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shared/use-query-retry')>()
  return {
    ...actual,
    useQueryRetry: (...args: Parameters<typeof actual.useQueryRetry>) =>
      mocks.retryOverride ?? actual.useQueryRetry(...args),
  }
})

// 记录按钮 props，便于在静态渲染里驱动「新建站点」的点击拦截。
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
    mocks.buttons.push({ ...props, children })
    return <button {...props}>{children}</button>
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
  dataUpdateCount?: number
  isPending?: boolean
  isSuccess?: boolean
  isError?: boolean
  isFetching?: boolean
  isStale?: boolean
  refetch?: ReturnType<typeof vi.fn>
}

function mockQuery(result: QueryResult = {}) {
  mocks.useSiteAllSites.mockReturnValue({
    data: undefined,
    dataUpdateCount: 0,
    isPending: false,
    isSuccess: false,
    isError: false,
    isFetching: false,
    isStale: false,
    refetch: vi.fn().mockResolvedValue(undefined),
    ...result,
  })
}

function makeCreatedSite(
  site: Pick<SiteRow, 'id' | 'name'> & Partial<SiteRow>,
  tableUpdateCountAtCreation = 0,
): AccountCreatedSite {
  return {
    tableUpdateCountAtCreation,
    site: {
      url: `https://${site.name}.example`,
      category: null,
      icon_url: null,
      notes: null,
      is_active: true,
      ...site,
    },
  }
}

function renderPicker(
  siteIds: number[] = [],
  overrides: {
    open?: boolean
    busy?: boolean
    fixedSite?: AccountFixedSite | null
    createdSites?: readonly AccountCreatedSite[]
    onNewSite?: () => void
    onAdd?: ReturnType<typeof vi.fn>
    onRemove?: ReturnType<typeof vi.fn>
  } = {},
) {
  const onAdd = overrides.onAdd ?? vi.fn()
  const onRemove = overrides.onRemove ?? vi.fn()
  const markup = renderToStaticMarkup(
    <AccountSitePicker
      siteIds={siteIds}
      fixedSite={overrides.fixedSite}
      createdSites={overrides.createdSites}
      open={overrides.open ?? true}
      busy={overrides.busy}
      onNewSite={overrides.onNewSite}
      onAdd={onAdd}
      onRemove={onRemove}
    />,
  )
  return { markup, onAdd, onRemove }
}

function newSiteButton() {
  return mocks.buttons.find((props) => {
    const children = props.children
    return Array.isArray(children) ? children.includes('新建站点') : children === '新建站点'
  })
}

beforeEach(() => {
  mocks.useSiteAllSites.mockReset()
  mocks.filterProps = undefined
  mocks.errorStateProps = undefined
  mocks.retryOverride = undefined
  mocks.buttons = []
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
  it('shows a compact error bar and retries the site table query', () => {
    const refetch = vi.fn().mockResolvedValue(undefined)
    mockQuery({ isError: true, refetch })
    const { markup } = renderPicker()

    expect(markup).toContain('站点列表加载失败。')
    expect(mocks.errorStateProps).toMatchObject({
      variant: 'compact',
      title: '站点列表加载失败。',
      onRetry: expect.any(Function),
      retrying: false,
    })
    expect(mocks.errorStateProps?.className).toBeUndefined()

    // 重试入口透传 refetch：点击即重新拉取整表站点，并复用查询自身防重。
    ;(mocks.errorStateProps?.onRetry as () => void)()
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(refetch).toHaveBeenCalledWith({ cancelRefetch: false })
  })

  it('does not render an error bar when the site table loads normally', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const { markup } = renderPicker()

    expect(mocks.errorStateProps).toBeUndefined()
    expect(markup).not.toContain('站点列表加载失败。')
  })

  it('does not render an error bar while the site table is loading for the first time', () => {
    mockQuery({ isPending: true, isSuccess: false, isError: false, isFetching: true })
    const { markup } = renderPicker()

    expect(mocks.errorStateProps).toBeUndefined()
    expect(markup).not.toContain('站点列表加载失败。')
  })

  it('keeps the error bar visible with retrying while a no-cache failure is retried', () => {
    mockQuery({ isPending: true, isSuccess: false, isError: false, isFetching: true })
    const retry = vi.fn()
    mocks.retryOverride = { retrying: true, showError: true, retry }
    const { markup } = renderPicker()

    expect(markup).toContain('站点列表加载失败。')
    expect(mocks.errorStateProps).toMatchObject({
      variant: 'compact',
      title: '站点列表加载失败。',
      retrying: true,
      onRetry: retry,
    })
    ;(mocks.errorStateProps?.onRetry as () => void)()
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

describe('AccountSitePicker fixed site', () => {
  it('shows the fixed site as selected without a remove button while keeping others removable', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const { markup } = renderPicker([7, 11], { fixedSite: { id: 7, name: 'gamma' } })

    expect(markup).toContain('gamma')
    expect(markup).not.toContain('aria-label="移除站点 gamma"')
    // 其他已选站点仍可正常移除。
    expect(markup).toContain('aria-label="移除站点 alpha"')
  })

  it('shows the fixed site name from props while the site table is loading', () => {
    mockQuery({ isPending: true })
    const { markup } = renderPicker([], { fixedSite: { id: 7, name: 'gamma' } })

    expect(markup).toContain('gamma')
    expect(markup).not.toContain('站点 #7')
    expect(markup).not.toContain('移除站点')
  })

  it('prefers the loaded site table entry once it is available', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const { markup } = renderPicker([7], { fixedSite: { id: 7, name: '旧名称' } })

    expect(markup).toContain('gamma')
    expect(markup).not.toContain('旧名称')
  })

  it('prefers the passed name over a stale cached row while the table is refreshing', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true, isFetching: true })
    const { markup } = renderPicker([7], { fixedSite: { id: 7, name: '新名称' } })

    expect(markup).toContain('新名称')
    expect(markup).not.toContain('gamma')
    expect(markup).not.toContain('aria-label="移除站点 新名称"')
  })

  it('shows the refreshed server row name once loading finishes', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true, isFetching: false })
    const { markup } = renderPicker([7], { fixedSite: { id: 7, name: '较旧的传入名称' } })

    expect(markup).toContain('gamma')
    expect(markup).not.toContain('较旧的传入名称')
  })

  it('keeps the fetched row name when the cache becomes stale without an active request', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true, isFetching: false, isStale: true })
    const { markup } = renderPicker([7], { fixedSite: { id: 7, name: '更旧的传入名称' } })

    expect(markup).toContain('gamma')
    expect(markup).not.toContain('更旧的传入名称')
  })

  it('falls back to the cached row while refreshing when no usable passed name exists', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true, isFetching: true })
    const { markup } = renderPicker([7], { fixedSite: { id: 7 } })

    expect(markup).toContain('gamma')
    expect(markup).not.toContain('站点 #7')
  })

  it('falls back to the id label for a missing fixed site without a passed name', () => {
    mockQuery({ data: { sites: [], total: 0 }, isSuccess: true, isFetching: true })
    const { markup } = renderPicker([], { fixedSite: { id: 7 } })

    expect(markup).toContain('站点 #7')
    expect(markup).not.toContain('移除站点')
  })

  it('auto-selects the fixed site and counts it toward the cap before siteIds catches up', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const ids = Array.from({ length: ACCOUNT_SITES_MAX - 1 }, (_, index) => index + 1000)
    const { markup } = renderPicker(ids, { fixedSite: { id: 7, name: 'gamma' } })

    expect(markup).toContain('gamma')
    expect(markup).toContain('最多 100 个站点')
    expect(mocks.filterProps?.disabled).toBe(true)
    expect(mocks.filterProps?.ariaDescribedBy).toBe('account-form-sites-max')
    expect(mocks.filterProps?.options).toEqual([{ value: '11', label: 'alpha' }])
  })

  it('excludes the fixed site from the addable options even when siteIds omits it', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    renderPicker([], { fixedSite: { id: 7, name: 'gamma' } })

    expect(mocks.filterProps?.options).toEqual([{ value: '11', label: 'alpha' }])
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

describe('AccountSitePicker new site entry', () => {
  it('hides the new-site button when no opener is provided', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const { markup } = renderPicker()

    expect(markup).toContain('所属站点')
    expect(markup).not.toContain('新建站点')
    expect(newSiteButton()).toBeUndefined()
  })

  it('renders the new-site button next to the label and opens the dialog when clicked', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const onNewSite = vi.fn()
    const { markup } = renderPicker([], { onNewSite })

    expect(markup).toContain('新建站点')
    expect(markup.indexOf('所属站点')).toBeLessThan(markup.indexOf('新建站点'))
    const button = newSiteButton()
    expect(button?.['aria-disabled']).toBeUndefined()
    expect(button?.['disabled']).toBeUndefined()
    ;(button?.['onClick'] as () => void)()
    expect(onNewSite).toHaveBeenCalledTimes(1)
  })

  it('marks the new-site button aria-disabled and blocks clicks while busy', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const onNewSite = vi.fn()
    const { markup } = renderPicker([], { busy: true, onNewSite })

    expect(markup).toContain('新建站点')
    const button = newSiteButton()
    expect(button?.['aria-disabled']).toBe(true)
    expect(button?.['disabled']).toBeUndefined()
    ;(button?.['onClick'] as () => void)()
    expect(onNewSite).not.toHaveBeenCalled()
  })

  it('blocks the new-site button at the 100-site cap and describes the limit', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const onNewSite = vi.fn()
    const ids = Array.from({ length: ACCOUNT_SITES_MAX }, (_, index) => index + 1)
    const { markup } = renderPicker(ids, { onNewSite })

    const button = newSiteButton()
    expect(button?.['aria-disabled']).toBe(true)
    expect(button?.['disabled']).toBeUndefined()
    expect(button?.['aria-describedby']).toBe('account-form-sites-max')
    ;(button?.['onClick'] as () => void)()
    expect(onNewSite).not.toHaveBeenCalled()
    expect(markup).toContain('最多 100 个站点')
  })

  it('allows opening the new-site dialog one below the cap', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const onNewSite = vi.fn()
    const ids = Array.from({ length: ACCOUNT_SITES_MAX - 1 }, (_, index) => index + 1)
    renderPicker(ids, { onNewSite })

    const button = newSiteButton()
    expect(button?.['aria-disabled']).toBeUndefined()
    expect(button?.['aria-describedby']).toBeUndefined()
    ;(button?.['onClick'] as () => void)()
    expect(onNewSite).toHaveBeenCalledTimes(1)
  })

  it('counts the fixed site toward the cap for the new-site button', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true })
    const onNewSite = vi.fn()
    const ids = Array.from({ length: ACCOUNT_SITES_MAX - 1 }, (_, index) => index + 1000)
    renderPicker(ids, { onNewSite, fixedSite: { id: 7, name: 'gamma' } })

    const button = newSiteButton()
    expect(button?.['aria-disabled']).toBe(true)
    expect(button?.['aria-describedby']).toBe('account-form-sites-max')
    ;(button?.['onClick'] as () => void)()
    expect(onNewSite).not.toHaveBeenCalled()
  })
})

describe('AccountSitePicker quick-created sites', () => {
  it('shows fallback names for consecutively created sites while the table has not loaded them', () => {
    mockQuery({ data: { sites, total: 3 }, isSuccess: true, isFetching: true, dataUpdateCount: 1 })
    const { markup } = renderPicker([21, 22], {
      createdSites: [
        makeCreatedSite({ id: 21, name: '新站点甲' }, 1),
        makeCreatedSite({ id: 22, name: '新站点乙' }, 1),
      ],
    })

    expect(markup.indexOf('新站点甲')).toBeLessThan(markup.indexOf('新站点乙'))
    expect(markup).toContain('aria-label="移除站点 新站点甲"')
    expect(markup).toContain('aria-label="移除站点 新站点乙"')
    expect(markup).not.toContain('站点 #21')
    expect(markup).not.toContain('站点 #22')
  })

  it('keeps fallback names visible while the table is still loading', () => {
    mockQuery({ isPending: true })
    const { markup } = renderPicker([21], {
      createdSites: [makeCreatedSite({ id: 21, name: '刚建的站点' }, 0)],
    })

    expect(markup).toContain('刚建的站点')
    expect(markup).not.toContain('站点 #21')
  })

  it('prefers the created response name over a stale table row while the table is refreshing', () => {
    mockQuery({
      data: { sites: [...sites, { ...sites[0], id: 21, name: '旧名称' }], total: 4 },
      dataUpdateCount: 1,
      isSuccess: true,
      isFetching: true,
    })
    const { markup } = renderPicker([21], {
      createdSites: [makeCreatedSite({ id: 21, name: '刚建的新名称' }, 1)],
    })

    expect(markup).toContain('刚建的新名称')
    expect(markup).not.toContain('旧名称')
  })

  it('uses the refreshed table name once the table is ready', () => {
    mockQuery({
      data: { sites: [...sites, { ...sites[0], id: 21, name: '服务端最新名称' }], total: 4 },
      dataUpdateCount: 2,
      isSuccess: true,
      isFetching: false,
    })
    const { markup } = renderPicker([21], {
      createdSites: [makeCreatedSite({ id: 21, name: '刚建时的名称' }, 1)],
    })

    expect(markup).toContain('服务端最新名称')
    expect(markup).not.toContain('刚建时的名称')
  })

  it('re-offers a removed created site while the cached table predates the creation', () => {
    mockQuery({
      data: { sites, total: 3 },
      dataUpdateCount: 1,
      isSuccess: true,
      isFetching: false,
    })
    const { onAdd } = renderPicker([], {
      createdSites: [makeCreatedSite({ id: 21, name: '新站点' }, 1)],
    })

    expect(mocks.filterProps?.options).toEqual([
      { value: '11', label: 'alpha' },
      { value: '7', label: 'gamma' },
      { value: '21', label: '新站点' },
    ])
    expect(mocks.filterProps?.disabled).toBeFalsy()
    expect(mocks.filterProps?.placeholder).toBe('添加站点')
    ;(mocks.filterProps?.onValueChange as (value: string) => void)('21')
    expect(onAdd).toHaveBeenCalledWith(21)
  })

  it('re-offers a removed created site when the cached site table is empty and not fetching', () => {
    mockQuery({
      data: { sites: [], total: 0 },
      dataUpdateCount: 1,
      isSuccess: true,
      isFetching: false,
    })
    renderPicker([], { createdSites: [makeCreatedSite({ id: 21, name: '新站点' }, 1)] })

    expect(mocks.filterProps?.options).toEqual([{ value: '21', label: '新站点' }])
    expect(mocks.filterProps?.disabled).toBeFalsy()
    expect(mocks.filterProps?.placeholder).toBe('添加站点')
  })

  it('keeps a removed created site selectable while the post-creation refresh is loading', () => {
    mockQuery({
      data: { sites, total: 3 },
      dataUpdateCount: 1,
      isSuccess: true,
      isFetching: true,
    })
    renderPicker([], { createdSites: [makeCreatedSite({ id: 21, name: '新站点' }, 1)] })

    expect(mocks.filterProps?.options).toContainEqual({ value: '21', label: '新站点' })
    expect(mocks.filterProps?.disabled).toBeFalsy()
  })

  it('keeps created candidates selectable while the site table has never loaded', () => {
    mockQuery({ isPending: true, isFetching: true, dataUpdateCount: 0 })
    renderPicker([], { createdSites: [makeCreatedSite({ id: 21, name: '新站点' }, 0)] })

    expect(mocks.filterProps?.options).toEqual([{ value: '21', label: '新站点' }])
    expect(mocks.filterProps?.disabled).toBeFalsy()
    expect(mocks.filterProps?.placeholder).toBe('添加站点')
  })

  it('keeps a removed created site selectable after a failed refresh and still offers retry', () => {
    const refetch = vi.fn().mockResolvedValue(undefined)
    mockQuery({
      data: { sites, total: 3 },
      dataUpdateCount: 1,
      isError: true,
      isFetching: false,
      refetch,
    })
    const { markup } = renderPicker([], {
      createdSites: [makeCreatedSite({ id: 21, name: '新站点' }, 1)],
    })

    expect(mocks.filterProps?.options).toEqual([
      { value: '11', label: 'alpha' },
      { value: '7', label: 'gamma' },
      { value: '21', label: '新站点' },
    ])
    expect(mocks.filterProps?.disabled).toBeFalsy()
    expect(markup).toContain('站点列表加载失败。')
    ;(mocks.errorStateProps?.onRetry as () => void)()
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('keeps created candidates selectable when the initial site table load failed', () => {
    mockQuery({ isError: true, dataUpdateCount: 0 })
    const { markup } = renderPicker([], {
      createdSites: [makeCreatedSite({ id: 21, name: '新站点' }, 0)],
    })

    expect(mocks.filterProps?.options).toEqual([{ value: '21', label: '新站点' }])
    expect(mocks.filterProps?.disabled).toBeFalsy()
    expect(markup).toContain('站点列表加载失败。')
  })

  it('lets consecutively created sites be reselected in order after being removed', () => {
    mockQuery({
      data: { sites: [], total: 0 },
      dataUpdateCount: 1,
      isSuccess: true,
      isFetching: true,
    })
    const createdSites = [
      makeCreatedSite({ id: 21, name: '新站点甲' }, 1),
      makeCreatedSite({ id: 22, name: '新站点乙' }, 1),
    ]
    const { onAdd } = renderPicker([22], { createdSites })

    // 甲已移除可重选，乙仍在已选里不再出现在候选中。
    expect(mocks.filterProps?.options).toEqual([{ value: '21', label: '新站点甲' }])
    ;(mocks.filterProps?.onValueChange as (value: string) => void)('21')
    expect(onAdd).toHaveBeenCalledWith(21)

    renderPicker([], { createdSites })
    expect(mocks.filterProps?.options).toEqual([
      { value: '21', label: '新站点甲' },
      { value: '22', label: '新站点乙' },
    ])
  })

  it('shows the all-selected placeholder when the only known active site is a selected created site', () => {
    mockQuery({ data: { sites: [], total: 0 }, dataUpdateCount: 1, isSuccess: true })
    renderPicker([21], { createdSites: [makeCreatedSite({ id: 21, name: '新站点' }, 1)] })

    expect(mocks.filterProps?.disabled).toBe(true)
    expect(mocks.filterProps?.placeholder).toBe('站点都已选中')
    expect(mocks.filterProps?.options).toEqual([])
  })

  it('does not duplicate a created site already present in the table and uses the table row', () => {
    mockQuery({
      data: {
        sites: [...sites, { ...sites[0], id: 21, name: '服务端名称', is_active: true }],
        total: 4,
      },
      dataUpdateCount: 2,
      isSuccess: true,
      isFetching: false,
    })
    renderPicker([], { createdSites: [makeCreatedSite({ id: 21, name: '刚建名称' }, 1)] })

    expect(mocks.filterProps?.options).toEqual([
      { value: '11', label: 'alpha' },
      { value: '7', label: 'gamma' },
      { value: '21', label: '服务端名称' },
    ])
  })

  it('keeps inactive table rows authoritative over an active local created row', () => {
    mockQuery({
      data: {
        sites: [...sites, { ...sites[0], id: 21, name: '已停用站点', is_active: false }],
        total: 4,
      },
      dataUpdateCount: 1,
      isSuccess: true,
      isFetching: true,
    })
    renderPicker([], { createdSites: [makeCreatedSite({ id: 21, name: '刚建名称' }, 1)] })

    expect(mocks.filterProps?.options).toEqual([
      { value: '11', label: 'alpha' },
      { value: '7', label: 'gamma' },
    ])
  })

  it('does not offer a locally created row marked inactive', () => {
    mockQuery({ data: { sites, total: 3 }, dataUpdateCount: 1, isSuccess: true })
    renderPicker([], {
      createdSites: [makeCreatedSite({ id: 21, name: '停用新站点', is_active: false }, 1)],
    })

    expect(mocks.filterProps?.options).toEqual([
      { value: '11', label: 'alpha' },
      { value: '7', label: 'gamma' },
    ])
  })

  it('never offers selected or fixed created sites as addable options', () => {
    mockQuery({ data: { sites: [], total: 0 }, dataUpdateCount: 1, isSuccess: true })
    renderPicker([21], {
      fixedSite: { id: 7, name: '固定站点' },
      createdSites: [
        makeCreatedSite({ id: 21, name: '已选新站点' }, 1),
        makeCreatedSite({ id: 7, name: '固定站点' }, 1),
        makeCreatedSite({ id: 22, name: '可加新站点' }, 1),
      ],
    })

    expect(mocks.filterProps?.options).toEqual([{ value: '22', label: '可加新站点' }])
  })

  it('drops created candidates once a post-creation table snapshot is settled without them', () => {
    mockQuery({
      data: { sites: [], total: 0 },
      dataUpdateCount: 2,
      isSuccess: true,
      isFetching: false,
    })
    renderPicker([], { createdSites: [makeCreatedSite({ id: 21, name: '已删除站点' }, 1)] })

    expect(mocks.filterProps?.options).toEqual([])
    expect(mocks.filterProps?.disabled).toBe(true)
    expect(mocks.filterProps?.placeholder).toBe('还没有站点')
  })

  it('does not revive a confirmed-deleted created site during a later refresh', () => {
    mockQuery({
      data: { sites, total: 3 },
      dataUpdateCount: 2,
      isSuccess: true,
      isFetching: true,
    })
    renderPicker([], { createdSites: [makeCreatedSite({ id: 21, name: '已删除站点' }, 1)] })

    expect(mocks.filterProps?.options).toEqual([
      { value: '11', label: 'alpha' },
      { value: '7', label: 'gamma' },
    ])
  })

  it('keeps the table entry for an existing fixed site while listing unselected created sites', () => {
    mockQuery({
      data: { sites: [...sites, { ...sites[0], id: 21, name: '整表名称' }], total: 4 },
      dataUpdateCount: 2,
      isSuccess: true,
      isFetching: false,
    })
    const { markup } = renderPicker([7], {
      fixedSite: { id: 7, name: 'gamma' },
      createdSites: [makeCreatedSite({ id: 21, name: '新建站点' }, 1)],
    })

    expect(markup).toContain('gamma')
    expect(markup).not.toContain('新建站点')
    expect(mocks.filterProps?.options).toContainEqual({ value: '21', label: '整表名称' })
  })
})
