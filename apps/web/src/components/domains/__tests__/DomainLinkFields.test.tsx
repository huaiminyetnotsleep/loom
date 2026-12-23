import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { AccountRow, SiteListRow } from '@/api'
import { makeAccount } from '@/components/accounts/__tests__/account-fixture'

const site: SiteListRow = {
  id: 1,
  name: 'Home NAS',
  url: 'http://nas.local:5000',
  category: '家庭服务',
  icon_url: null,
  notes: null,
  is_active: true,
  account_count: 0,
}

const mocks = vi.hoisted(() => ({
  sites: [] as SiteListRow[],
  sitesPending: false,
  sitesError: false,
  accounts: [] as AccountRow[],
  accountsPending: false,
  accountsError: false,
  sitesRefetch: vi.fn(),
  accountsRefetch: vi.fn(),
  // 按渲染顺序捕获的下拉替身 props：注册商站点、注册商账号、DNS 站点、DNS 账号。
  selects: [] as Record<string, unknown>[],
  // 按渲染顺序捕获的 + 按钮替身 props：注册商站点、注册商账号、DNS 站点、DNS 账号。
  buttons: [] as Record<string, unknown>[],
  errorRows: [] as {
    variant?: string
    title?: string
    onRetry?: () => void
    retrying?: boolean
  }[],
}))

// 可筛选下拉的选项与交互都在打开后的浮层里，静态标记看不到；替身按渲染顺序
// 记录 props（供用例断言 aria 属性、disabled、占位文案与补位选项，并直接驱动
// onValueChange 模拟用户选择）。
vi.mock('@/components/shared/FilterableSelect', () => ({
  FilterableSelect: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.selects.push(props)
    return <div data-stub="filterable-select">{props.children}</div>
  },
}))

// + 按钮只关心 props（aria 名称、aria-disabled 与点击拦截），用替身记录后渲染普通按钮。
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
    mocks.buttons.push(props)
    return (
      <button
        type="button"
        data-stub="button"
        aria-label={props['aria-label'] as string | undefined}
        aria-disabled={props['aria-disabled'] as boolean | undefined}
        className={props.className as string | undefined}
      >
        {children}
      </button>
    )
  },
}))

// 透传 Tooltip：静态渲染下断言按钮与悬停文案一起出现。
vi.mock('@/components/ui/tooltip', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>
  return {
    TooltipProvider: Pass,
    Tooltip: Pass,
    TooltipTrigger: Pass,
    TooltipContent: ({ children }: { children?: ReactNode }) => (
      <span data-testid="tooltip-content">{children}</span>
    ),
  }
})

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: { variant?: string; title?: string; onRetry?: () => void }) => {
    mocks.errorRows.push(props)
    return (
      <div data-stub="query-error-state" data-variant={props.variant}>
        <span role="alert">{props.title}</span>
        <button type="button" onClick={props.onRetry}>
          重试
        </button>
      </div>
    )
  },
}))

import {
  DomainLinkFields,
  accountOptionsForSite,
  activeSiteOptions,
  withSelectedAccountPadded,
  withSelectedSitePadded,
} from '../DomainLinkFields'

const values = {
  registrarSiteId: null,
  registrarAccountId: null,
  dnsSiteId: null,
  dnsAccountId: null,
}

/** 空概要：新建且无模板时，四个关联都没有域名自带的名称。 */
const noSummaries = {
  registrarSite: null,
  registrarAccount: null,
  dnsSite: null,
  dnsAccount: null,
}

function renderFields(overrides: Partial<Parameters<typeof DomainLinkFields>[0]> = {}) {
  const sitesReady = !mocks.sitesPending && !mocks.sitesError
  const accountsReady = !mocks.accountsPending && !mocks.accountsError
  return renderToStaticMarkup(
    <DomainLinkFields
      values={values}
      summaries={noSummaries}
      errors={{}}
      onSiteChange={vi.fn()}
      onAccountChange={vi.fn()}
      sites={sitesReady ? mocks.sites : []}
      accounts={accountsReady ? mocks.accounts : []}
      sitesReady={sitesReady}
      accountsReady={accountsReady}
      sitesError={mocks.sitesError}
      accountsError={mocks.accountsError}
      onRetrySites={mocks.sitesRefetch}
      onRetryAccounts={mocks.accountsRefetch}
      onNewSite={vi.fn()}
      onNewAccount={vi.fn()}
      {...overrides}
    />,
  )
}

function resetMocks() {
  mocks.sites = []
  mocks.sitesPending = false
  mocks.sitesError = false
  mocks.accounts = []
  mocks.accountsPending = false
  mocks.accountsError = false
  mocks.selects = []
  mocks.buttons = []
  mocks.errorRows = []
  mocks.sitesRefetch.mockClear()
  mocks.accountsRefetch.mockClear()
}

describe('candidate helpers', () => {
  it('lists only active sites for the site dropdown', () => {
    const options = activeSiteOptions([
      site,
      { ...site, id: 2, name: '停用的站点', is_active: false },
    ])
    expect(options).toEqual([{ id: 1, label: 'Home NAS' }])
  })

  it('pads a deactivated selected site and marks a missing one as deleted', () => {
    const options = activeSiteOptions([site])
    expect(withSelectedSitePadded(options, [site], 1, null, true)).toBe(options)
    expect(
      withSelectedSitePadded(
        options,
        [site, { ...site, id: 3, is_active: false }],
        3,
        { id: 3, name: 'Home NAS' },
        true,
      ),
    ).toEqual([
      { id: 1, label: 'Home NAS' },
      { id: 3, label: 'Home NAS（已停用）' },
    ])
    // 整表里也没有：已删除。有域名自带概要名的用概要名，否则用编号兜底。
    expect(withSelectedSitePadded(options, [site], 99, { id: 99, name: '旧站点' }, true)).toEqual([
      { id: 1, label: 'Home NAS' },
      { id: 99, label: '旧站点（已删除）' },
    ])
    expect(withSelectedSitePadded(options, [site], 99, null, true)).toEqual([
      { id: 1, label: 'Home NAS' },
      { id: 99, label: '站点 #99（已删除）' },
    ])
    expect(withSelectedSitePadded(options, [site], null, null, true)).toBe(options)
  })

  it('falls back to the domain summary for the selected site while candidates are unavailable', () => {
    // 加载中与加载失败同样处理：概要名原样显示，不带停用/删除标注。
    expect(withSelectedSitePadded([], [], 5, { id: 5, name: 'Cloudflare' }, false)).toEqual([
      { id: 5, label: 'Cloudflare' },
    ])
    // 概要与编号对不上（理论外情况）：编号兜底，同样不加标注。
    expect(withSelectedSitePadded([], [], 5, { id: 6, name: '别的站点' }, false)).toEqual([
      { id: 5, label: '站点 #5' },
    ])
  })

  it('offers accounts bound to the site plus accounts bound to none, active only', () => {
    const accounts = [
      makeAccount({ id: 7, name: null, identifier: 'ops@example.com', site_ids: [1] }),
      makeAccount({ id: 8, name: '自由账号', identifier: 'free@example.com', site_ids: [] }),
      makeAccount({ id: 9, name: '别的站点', identifier: 'other@example.com', site_ids: [5] }),
      makeAccount({
        id: 10,
        name: '停用账号',
        identifier: 'off@example.com',
        site_ids: [1],
        is_active: false,
      }),
    ]
    expect(accountOptionsForSite(accounts, 1)).toEqual([
      { id: 7, label: 'ops@example.com' },
      { id: 8, label: '自由账号' },
    ])
    expect(accountOptionsForSite(accounts, null)).toEqual([])
  })

  it('pads a deactivated selected account and marks a missing one as deleted', () => {
    const accounts = [makeAccount({ id: 7, site_ids: [1] })]
    const options = accountOptionsForSite(accounts, 1)
    expect(
      withSelectedAccountPadded(
        options,
        accounts,
        7,
        { id: 7, name: 'GitHub 工作号', identifier: '007-Dev@example.com' },
        true,
      ),
    ).toBe(options)
    const deactivated = makeAccount({
      id: 8,
      name: null,
      identifier: 'off@example.com',
      site_ids: [1],
      is_active: false,
    })
    expect(withSelectedAccountPadded(options, [...accounts, deactivated], 8, null, true)).toEqual([
      { id: 7, label: 'GitHub 工作号' },
      { id: 8, label: 'off@example.com（已停用）' },
    ])
    expect(
      withSelectedAccountPadded(
        options,
        accounts,
        99,
        { id: 99, name: '旧账号', identifier: 'old@example.com' },
        true,
      ),
    ).toEqual([
      { id: 7, label: 'GitHub 工作号' },
      { id: 99, label: '旧账号（已删除）' },
    ])
    expect(withSelectedAccountPadded(options, accounts, 99, null, true)).toEqual([
      { id: 7, label: 'GitHub 工作号' },
      { id: 99, label: '账号 #99（已删除）' },
    ])
  })

  it('falls back to the domain summary for the selected account while candidates are unavailable', () => {
    // 概要有名称时原样显示。
    expect(
      withSelectedAccountPadded(
        [],
        [],
        7,
        { id: 7, name: '部署机器人', identifier: 'bot@example.com' },
        false,
      ),
    ).toEqual([{ id: 7, label: '部署机器人' }])
    // 名称缺失或与登录账号一致时退回登录账号。
    expect(
      withSelectedAccountPadded(
        [],
        [],
        7,
        { id: 7, name: null, identifier: 'bot@example.com' },
        false,
      ),
    ).toEqual([{ id: 7, label: 'bot@example.com' }])
    expect(
      withSelectedAccountPadded(
        [],
        [],
        7,
        { id: 7, name: 'bot@example.com', identifier: 'bot@example.com' },
        false,
      ),
    ).toEqual([{ id: 7, label: 'bot@example.com' }])
  })
})

describe('DomainLinkFields rendering', () => {
  beforeEach(resetMocks)

  /** 取指定 id（触发器 id）的下拉替身 props；多次渲染时取最新一次（同原替身的覆盖语义）。 */
  const selectById = (id: string) => {
    for (let index = mocks.selects.length - 1; index >= 0; index -= 1) {
      if (mocks.selects[index]?.id === id) return mocks.selects[index]
    }
    return undefined
  }
  /** 四个下拉全部选项的文案，按渲染顺序拼接。 */
  const allOptionLabels = () =>
    mocks.selects
      .flatMap((select) => (select.options as { label: string }[]).map((option) => option.label))
      .join('\n')

  it('names all four dropdowns and renders both groups in order', () => {
    const markup = renderFields()

    expect(markup).toContain('注册商')
    expect(markup).toContain('DNS')
    // 替身按渲染顺序捕获四个下拉：可读名称全部就位，且注册商组在 DNS 组之前。
    expect(mocks.selects.map((select) => select.ariaLabel)).toEqual([
      '注册商站点',
      '注册商账号，先选站点',
      'DNS 站点',
      'DNS 账号，先选站点',
    ])
  })

  it('keeps the enabled account dropdown name free of the pick-a-site reason', () => {
    // 禁用：可读名称带「先选站点」；站点下拉的名称不带后缀。
    renderFields()
    expect(selectById('domain-form-registrar-account')?.ariaLabel).toBe('注册商账号，先选站点')
    expect(selectById('domain-form-dns-account')?.ariaLabel).toBe('DNS 账号，先选站点')
    expect(selectById('domain-form-registrar-site')?.ariaLabel).toBe('注册商站点')

    // 启用：可读名称保持原样。
    renderFields({ values: { ...values, registrarSiteId: 1 } })
    expect(selectById('domain-form-registrar-account')?.ariaLabel).toBe('注册商账号')
    expect(selectById('domain-form-dns-account')?.ariaLabel).toBe('DNS 账号，先选站点')
  })

  it('disables the account dropdown with a hint until its own site is chosen', () => {
    renderFields()
    expect(selectById('domain-form-registrar-account')?.disabled).toBe(true)
    expect(selectById('domain-form-dns-account')?.disabled).toBe(true)
    // 禁用态的触发器直接显示占位文案「先选站点」（真实组件的静态标记里可见，
    // 由 DomainFormDialog 的测试覆盖）。
    expect(selectById('domain-form-registrar-account')?.placeholder).toBe('先选站点')
    expect(selectById('domain-form-dns-account')?.placeholder).toBe('先选站点')

    // 只选了注册商的站点：注册商账号可用，DNS 账号仍然禁用。
    renderFields({ values: { ...values, registrarSiteId: 1 } })
    expect(selectById('domain-form-registrar-account')?.disabled).toBe(false)
    expect(selectById('domain-form-dns-account')?.disabled).toBe(true)
    expect(selectById('domain-form-registrar-account')?.placeholder).toBe('无')
  })

  it('shows a details message under the matching dropdown with aria-invalid', () => {
    const markup = renderFields({
      errors: { registrar_account_id: '该账号不属于所选站点' },
    })

    expect(markup).toContain('该账号不属于所选站点')
    expect(selectById('domain-form-registrar-account')?.ariaInvalid).toBe(true)
    expect(selectById('domain-form-registrar-account')?.ariaDescribedBy).toBe(
      'domain-form-registrar-account-error',
    )
    expect(markup).toContain('id="domain-form-registrar-account-error"')
  })

  it('merges site and account candidate failures into one compact retry bar', () => {
    mocks.sitesError = true
    mocks.accountsError = true
    const markup = renderFields()

    expect(mocks.errorRows).toEqual([
      {
        variant: 'compact',
        title: '站点与账号候选加载失败。',
        onRetry: expect.any(Function),
        retrying: false,
      },
    ])
    expect(markup).toContain('站点与账号候选加载失败。')
    expect(markup).toContain('重试')
    expect(markup.match(/data-stub="query-error-state"/g)).toHaveLength(1)
  })

  it('keeps the failed candidate bar visible and retrying during a no-cache retry', () => {
    // 无缓存初次失败重试时 isError 会立刻变 false，但站点候选仍在手动重试中。
    mocks.sitesError = false
    mocks.accountsError = false
    const markup = renderFields({ sitesRetrying: true })

    expect(mocks.errorRows).toEqual([
      {
        variant: 'compact',
        title: '站点候选加载失败。',
        onRetry: expect.any(Function),
        retrying: true,
      },
    ])
    expect(markup).toContain('站点候选加载失败。')
    expect(markup).toContain('data-stub="query-error-state"')
  })

  it('keeps the merged bar retrying while any failed candidate retry is still in flight', () => {
    mocks.sitesError = false
    mocks.accountsError = true
    renderFields({ sitesError: false, accountsError: true, accountsRetrying: true })

    expect(mocks.errorRows).toEqual([
      {
        variant: 'compact',
        title: '账号候选加载失败。',
        onRetry: expect.any(Function),
        retrying: true,
      },
    ])
  })

  it('does not render the error bar when candidates load fine', () => {
    const markup = renderFields()
    expect(mocks.errorRows).toHaveLength(0)
    expect(markup).not.toContain('候选加载失败')
    expect(markup).not.toContain('data-stub="query-error-state"')
  })

  it('shows the selected site and account from the domain summaries while candidates load', () => {
    mocks.sitesPending = true
    mocks.accountsPending = true
    renderFields({
      values: { ...values, registrarSiteId: 5, registrarAccountId: 7 },
      summaries: {
        registrarSite: { id: 5, name: 'Cloudflare' },
        registrarAccount: { id: 7, name: '部署机器人', identifier: 'bot@example.com' },
        dnsSite: null,
        dnsAccount: null,
      },
    })

    expect(selectById('domain-form-registrar-site')?.value).toBe('5')
    expect(selectById('domain-form-registrar-account')?.value).toBe('7')
    // 候选不可用时概要名原样进选项，不带停用/删除标注。
    expect(allOptionLabels()).toContain('Cloudflare')
    expect(allOptionLabels()).toContain('部署机器人')
    expect(allOptionLabels()).not.toContain('已停用')
    expect(allOptionLabels()).not.toContain('已删除')
  })

  it('still uses the domain summaries when the candidate queries fail', () => {
    mocks.sitesError = true
    mocks.accountsError = true
    renderFields({
      values: { ...values, registrarSiteId: 5, registrarAccountId: 7 },
      summaries: {
        registrarSite: { id: 5, name: 'Cloudflare' },
        registrarAccount: { id: 7, name: '部署机器人', identifier: 'bot@example.com' },
        dnsSite: null,
        dnsAccount: null,
      },
    })

    expect(selectById('domain-form-registrar-site')?.value).toBe('5')
    expect(selectById('domain-form-registrar-account')?.value).toBe('7')
    expect(allOptionLabels()).toContain('Cloudflare')
    expect(allOptionLabels()).toContain('部署机器人')
    expect(allOptionLabels()).not.toContain('已停用')
    expect(allOptionLabels()).not.toContain('已删除')
  })

  it('marks the selected site as deactivated once candidates load and include it', () => {
    mocks.sites = [{ ...site, id: 5, name: 'Cloudflare', is_active: false }]
    renderFields({
      values: { ...values, registrarSiteId: 5 },
      summaries: {
        registrarSite: { id: 5, name: 'Cloudflare' },
        registrarAccount: null,
        dnsSite: null,
        dnsAccount: null,
      },
    })

    const siteSelect = selectById('domain-form-registrar-site')
    expect(siteSelect?.value).toBe('5')
    expect((siteSelect?.options as { label: string }[]).map((option) => option.label)).toEqual([
      '无',
      'Cloudflare（已停用）',
    ])
    expect(allOptionLabels()).not.toContain('已删除')
  })

  it('marks the selected site as deleted once candidates load without it', () => {
    mocks.sites = [site]
    renderFields({
      values: { ...values, registrarSiteId: 5 },
      summaries: {
        registrarSite: { id: 5, name: 'Cloudflare' },
        registrarAccount: null,
        dnsSite: null,
        dnsAccount: null,
      },
    })

    const siteSelect = selectById('domain-form-registrar-site')
    expect(siteSelect?.value).toBe('5')
    expect((siteSelect?.options as { label: string }[]).map((option) => option.label)).toEqual([
      '无',
      'Home NAS',
      'Cloudflare（已删除）',
    ])
    expect(allOptionLabels()).not.toContain('已停用')
  })

  it('marks the selected account as deleted once candidates load without it', () => {
    mocks.sites = [site]
    mocks.accounts = [makeAccount({ id: 7, site_ids: [1] })]
    renderFields({
      values: { ...values, registrarSiteId: 1, registrarAccountId: 99 },
      summaries: {
        registrarSite: null,
        registrarAccount: { id: 99, name: '旧账号', identifier: 'old@example.com' },
        dnsSite: null,
        dnsAccount: null,
      },
    })

    const accountSelect = selectById('domain-form-registrar-account')
    expect(accountSelect?.value).toBe('99')
    expect((accountSelect?.options as { label: string }[]).map((option) => option.label)).toEqual([
      '无',
      'GitHub 工作号',
      '旧账号（已删除）',
    ])
    expect(allOptionLabels()).not.toContain('已停用')
  })
})

describe('DomainLinkFields site-change wiring', () => {
  beforeEach(resetMocks)

  /** 按渲染顺序取第 index 个下拉替身的 props：0 注册商站点、1 注册商账号、2 DNS 站点、3 DNS 账号。 */
  const selectAt = (index: number) => mocks.selects[index]
  /** 取指定下拉替身的 onValueChange，直接驱动一次用户选择。 */
  const pick = (index: number, value: string) =>
    (selectAt(index)?.onValueChange as ((value: string) => void) | undefined)?.(value)

  it('tells the form to clear the chosen account when the newly picked site drops it', () => {
    mocks.accounts = [
      makeAccount({ id: 7, name: null, identifier: 'ops@example.com', site_ids: [1] }),
    ]
    const onSiteChange = vi.fn()
    const onAccountChange = vi.fn()
    renderFields({
      values: { ...values, registrarSiteId: 1, registrarAccountId: 7 },
      onSiteChange,
      onAccountChange,
    })

    // 用户把注册商站点从 1 换成 2：原账号只挂了站点 1，组件连带通知表单清空账号。
    pick(0, '2')
    expect(onSiteChange).toHaveBeenCalledWith('registrar', 2)
    expect(onAccountChange).toHaveBeenCalledWith('registrar', null)
    // 清空通知在站点变更之后追加发出。
    expect(onSiteChange.mock.invocationCallOrder[0]).toBeLessThan(
      onAccountChange.mock.invocationCallOrder[0],
    )
  })

  it('keeps an account bound to no site when the site changes', () => {
    mocks.accounts = [
      makeAccount({ id: 7, name: null, identifier: 'ops@example.com', site_ids: [] }),
    ]
    const onAccountChange = vi.fn()
    renderFields({
      values: { ...values, registrarSiteId: 1, registrarAccountId: 7 },
      onAccountChange,
    })

    pick(0, '2')
    expect(onAccountChange).not.toHaveBeenCalled()
  })

  it('keeps an account bound to the newly picked site', () => {
    mocks.accounts = [makeAccount({ id: 8, site_ids: [2] })]
    const onAccountChange = vi.fn()
    renderFields({
      values: { ...values, registrarSiteId: 1, registrarAccountId: 8 },
      onAccountChange,
    })

    pick(0, '2')
    expect(onAccountChange).not.toHaveBeenCalled()
  })

  it('clears an account that is no longer among the candidates when the site changes', () => {
    mocks.accounts = [
      makeAccount({ id: 7, name: null, identifier: 'ops@example.com', site_ids: [1] }),
    ]
    const onSiteChange = vi.fn()
    const onAccountChange = vi.fn()
    renderFields({
      values: { ...values, registrarSiteId: 1, registrarAccountId: 99 },
      onSiteChange,
      onAccountChange,
    })

    // 勾着的账号 99 在候选整表里已不存在（已被删除）：换站点时一并清掉。
    pick(0, '2')
    expect(onSiteChange).toHaveBeenCalledWith('registrar', 2)
    expect(onAccountChange).toHaveBeenCalledWith('registrar', null)
  })

  it('routes the same keep-or-clear wiring through the DNS group', () => {
    mocks.accounts = [
      makeAccount({ id: 7, name: null, identifier: 'ops@example.com', site_ids: [1] }),
    ]
    const onSiteChange = vi.fn()
    const onAccountChange = vi.fn()
    renderFields({
      values: { ...values, dnsSiteId: 1, dnsAccountId: 7 },
      onSiteChange,
      onAccountChange,
    })

    // DNS 站点改回「无」：账号一律清空。
    pick(2, 'none')
    expect(onSiteChange).toHaveBeenCalledWith('dns', null)
    expect(onAccountChange).toHaveBeenCalledWith('dns', null)
  })

  it('forwards the account pick straight to the form', () => {
    const onAccountChange = vi.fn()
    renderFields({ values: { ...values, registrarSiteId: 1 }, onAccountChange })

    pick(1, '8')
    pick(1, 'none')
    expect(onAccountChange.mock.calls).toEqual([
      ['registrar', 8],
      ['registrar', null],
    ])
  })
})

describe('DomainLinkFields quick-create buttons', () => {
  beforeEach(resetMocks)

  const tooltipTexts = (markup: string) =>
    Array.from(markup.matchAll(/<span data-testid="tooltip-content">([^<]*)<\/span>/g)).map(
      (match) => match[1],
    )

  it('renders a + button right after each dropdown with group-specific names and tooltips', () => {
    const markup = renderFields()

    expect(mocks.buttons.map((button) => button['aria-label'])).toEqual([
      '新建注册商站点',
      '新建注册商账号，先选站点',
      '新建 DNS 站点',
      '新建 DNS 账号，先选站点',
    ])
    expect(tooltipTexts(markup)).toEqual([
      '新建注册商站点',
      '先选站点再新建账号',
      '新建 DNS 站点',
      '先选站点再新建账号',
    ])
    // 未选站点时账号 + 不可用并说明原因；站点 + 不受影响。
    expect(mocks.buttons[0]['aria-disabled']).toBeUndefined()
    expect(mocks.buttons[1]['aria-disabled']).toBe(true)
    expect(mocks.buttons[2]['aria-disabled']).toBeUndefined()
    expect(mocks.buttons[3]['aria-disabled']).toBe(true)
  })

  it('keeps the desktop two-column and mobile single-column layout around the + buttons', () => {
    const markup = renderFields()

    expect(markup).toContain('grid grid-cols-1 gap-2 sm:grid-cols-2')
    // 每格一个铺满宽度的下拉，+ 叠在同一个控件的尾部，不再单独占一行宽度。
    expect(markup.match(/<div class="relative min-w-0">/g)).toHaveLength(4)
    expect(markup).not.toContain('flex items-center gap-1.5')
    expect(mocks.selects.map((select) => select.className)).toEqual([
      'w-full min-w-0 pl-2.5 pr-9',
      'w-full min-w-0 pl-2.5 pr-9',
      'w-full min-w-0 pl-2.5 pr-9',
      'w-full min-w-0 pl-2.5 pr-9',
    ])
  })

  it('positions each + as a sibling overlay at the dropdown tail, never inside the trigger', () => {
    const markup = renderFields()

    // 静态标记里下拉替身先出现、紧接着就是它的 + 按钮（兄弟节点），没有嵌套。
    expect(
      markup.match(
        /<div data-stub="filterable-select"><\/div><button type="button" data-stub="button"/g,
      ),
    ).toHaveLength(4)
    expect(mocks.buttons).toHaveLength(4)
    for (const button of mocks.buttons) {
      expect(button.type).toBe('button')
      expect(button.className).toContain('absolute inset-y-0.5 right-0.5')
      expect(button.className).toContain(
        'before:absolute before:inset-y-1 before:left-0 before:w-px',
      )
    }
    // 触发器自身保留右侧 pr-9（36px）：箭头在分隔线左侧，+ 只盖住尾部 30px。
    for (const select of mocks.selects) {
      expect(select.className).toContain('pr-9')
    }
  })

  it('dims only the disabled + icon and divider without hover feedback while keeping aria-disabled focusable', () => {
    const markup = renderFields()

    // 站点 +（第 0、2 个）可用：保留幽灵按钮悬停，不带禁用类。
    for (const index of [0, 2]) {
      const button = mocks.buttons[index] as Record<string, unknown>
      expect(button['aria-disabled']).toBeUndefined()
      expect(button.className).not.toContain('cursor-not-allowed')
      expect(button.className).not.toContain('hover:bg-transparent')
    }
    // 未选站点时账号 +（第 1、3 个）禁用：只淡化图标和分隔线，不给按钮整体加 opacity，
    // 去掉悬停底色，无原生 disabled。
    for (const index of [1, 3]) {
      const button = mocks.buttons[index] as Record<string, unknown>
      expect(button['aria-disabled']).toBe(true)
      expect(button).not.toHaveProperty('disabled')
      expect(button.className).toContain('cursor-not-allowed')
      expect(button.className).not.toMatch(/(^|\s)opacity-50(\s|$)/)
      expect(button.className).toContain('[&_svg]:text-muted-foreground/50')
      expect(button.className).toContain('before:opacity-50')
      expect(button.className).toContain(
        'hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent',
      )
    }
    expect(markup).not.toContain('disabled=""')
  })

  it('enables only the account + of the group whose own site is selected', () => {
    mocks.sites = [site, { ...site, id: 2, name: 'DNS 站点' }]
    renderFields({ values: { ...values, registrarSiteId: 1, dnsSiteId: null } })

    expect(mocks.buttons[1]['aria-label']).toBe('新建注册商账号')
    expect(mocks.buttons[1]['aria-disabled']).toBeUndefined()
    expect(mocks.buttons[3]['aria-label']).toBe('新建 DNS 账号，先选站点')
    expect(mocks.buttons[3]['aria-disabled']).toBe(true)

    mocks.buttons = []
    const markup = renderFields({ values: { ...values, registrarSiteId: null, dnsSiteId: 2 } })
    expect(tooltipTexts(markup)).toEqual([
      '新建注册商站点',
      '先选站点再新建账号',
      '新建 DNS 站点',
      '新建 DNS 账号',
    ])
    expect(mocks.buttons[1]['aria-disabled']).toBe(true)
    expect(mocks.buttons[3]['aria-disabled']).toBeUndefined()
  })

  it('wires each + click to the matching group callback and blocks disabled account buttons', () => {
    mocks.sites = [site]
    const onNewSite = vi.fn()
    const onNewAccount = vi.fn()
    renderFields({
      values: { ...values, registrarSiteId: 1, dnsSiteId: null },
      onNewSite,
      onNewAccount,
    })
    const click = (index: number) => (mocks.buttons[index]?.onClick as (() => void) | undefined)?.()

    click(0)
    click(1)
    click(2)
    // DNS 尚未选站点：账号 + 的点击被拦截。
    click(3)

    expect(onNewSite.mock.calls).toEqual([['registrar'], ['dns']])
    expect(onNewAccount.mock.calls).toEqual([['registrar']])
  })

  it('blocks the deleted group’s account + with a reselect hint and keeps its site + usable', () => {
    mocks.sites = [site]
    const onNewSite = vi.fn()
    const onNewAccount = vi.fn()
    const markup = renderFields({
      values: { ...values, registrarSiteId: 5, dnsSiteId: 1 },
      onNewSite,
      onNewAccount,
    })

    // 站点下拉已按整表判为「已删除」，账号 + 同步按同一判定拦截并给出重选提示。
    const registrarSiteOptions = mocks.selects[0]?.options as { label: string }[]
    expect(registrarSiteOptions.map((option) => option.label)).toEqual([
      '无',
      'Home NAS',
      '站点 #5（已删除）',
    ])
    expect(mocks.buttons.map((button) => button['aria-label'])).toEqual([
      '新建注册商站点',
      '新建注册商账号，请先重选站点',
      '新建 DNS 站点',
      '新建 DNS 账号',
    ])
    expect(tooltipTexts(markup)).toEqual([
      '新建注册商站点',
      '请先重选站点再新建账号',
      '新建 DNS 站点',
      '新建 DNS 账号',
    ])
    expect(mocks.buttons[0]?.['aria-disabled']).toBeUndefined()
    expect(mocks.buttons[1]?.['aria-disabled']).toBe(true)
    expect(mocks.buttons[2]?.['aria-disabled']).toBeUndefined()
    expect(mocks.buttons[3]?.['aria-disabled']).toBeUndefined()

    const click = (index: number) => (mocks.buttons[index]?.onClick as (() => void) | undefined)?.()
    click(0)
    click(1)
    click(2)
    click(3)
    // 已删除站点的账号 + 点击被拦截；站点 + 仍可用（立即建站→建账号路径不受影响），另一组独立。
    expect(onNewSite.mock.calls).toEqual([['registrar'], ['dns']])
    expect(onNewAccount.mock.calls).toEqual([['dns']])
  })

  it('applies the same deleted-site block independently to the DNS group', () => {
    mocks.sites = [site]
    const onNewAccount = vi.fn()
    renderFields({
      values: { ...values, registrarSiteId: 1, dnsSiteId: 5 },
      onNewAccount,
    })

    expect(mocks.buttons.map((button) => button['aria-label'])).toEqual([
      '新建注册商站点',
      '新建注册商账号',
      '新建 DNS 站点',
      '新建 DNS 账号，请先重选站点',
    ])
    expect(mocks.buttons[1]?.['aria-disabled']).toBeUndefined()
    expect(mocks.buttons[3]?.['aria-disabled']).toBe(true)

    const click = (index: number) => (mocks.buttons[index]?.onClick as (() => void) | undefined)?.()
    click(1)
    click(3)
    expect(onNewAccount.mock.calls).toEqual([['registrar']])
  })

  it('does not treat loading or failed site candidates as a deleted site', () => {
    mocks.sitesPending = true
    const onNewAccount = vi.fn()
    renderFields({
      values: { ...values, registrarSiteId: 5, dnsSiteId: 5 },
      onNewAccount,
    })
    expect(mocks.buttons.map((button) => button['aria-label'])).toEqual([
      '新建注册商站点',
      '新建注册商账号',
      '新建 DNS 站点',
      '新建 DNS 账号',
    ])
    expect(mocks.buttons[1]?.['aria-disabled']).toBeUndefined()
    expect(mocks.buttons[3]?.['aria-disabled']).toBeUndefined()
    const click = (index: number) => (mocks.buttons[index]?.onClick as (() => void) | undefined)?.()
    click(1)
    click(3)
    expect(onNewAccount.mock.calls).toEqual([['registrar'], ['dns']])

    resetMocks()
    mocks.sites = [site]
    mocks.sitesError = true
    const failedOnNewAccount = vi.fn()
    renderFields({
      values: { ...values, registrarSiteId: 5, dnsSiteId: 5 },
      onNewAccount: failedOnNewAccount,
    })
    expect(mocks.buttons[1]?.['aria-label']).toBe('新建注册商账号')
    expect(mocks.buttons[1]?.['aria-disabled']).toBeUndefined()
    expect(mocks.buttons[3]?.['aria-label']).toBe('新建 DNS 账号')
    expect(mocks.buttons[3]?.['aria-disabled']).toBeUndefined()
    click(1)
    click(3)
    expect(failedOnNewAccount.mock.calls).toEqual([['registrar'], ['dns']])
  })

  it('does not treat a deactivated site as deleted for the account +', () => {
    mocks.sites = [{ ...site, id: 5, name: '旧站点', is_active: false }]
    const onNewAccount = vi.fn()
    renderFields({ values: { ...values, registrarSiteId: 5 }, onNewAccount })

    const siteOptions = mocks.selects[0]?.options as { label: string }[]
    expect(siteOptions.map((option) => option.label)).toEqual(['无', '旧站点（已停用）'])
    expect(mocks.buttons[1]?.['aria-label']).toBe('新建注册商账号')
    expect(mocks.buttons[1]?.['aria-disabled']).toBeUndefined()
    const click = (index: number) => (mocks.buttons[index]?.onClick as (() => void) | undefined)?.()
    click(1)
    expect(onNewAccount).toHaveBeenCalledWith('registrar')
  })

  it('keeps a freshly created site pending in the merged candidates eligible for the account +', () => {
    mocks.sites = [site, { ...site, id: 21, name: '刚建站点' }]
    renderFields({ values: { ...values, registrarSiteId: 21, dnsSiteId: null } })

    expect(mocks.buttons[1]?.['aria-label']).toBe('新建注册商账号')
    expect(mocks.buttons[1]?.['aria-disabled']).toBeUndefined()
  })

  it('uses aria-disabled instead of native disabled while saving and intercepts every + click', () => {
    const onNewSite = vi.fn()
    const onNewAccount = vi.fn()
    const markup = renderFields({
      values: { ...values, registrarSiteId: 1, dnsSiteId: 2 },
      saving: true,
      onNewSite,
      onNewAccount,
    })

    expect(mocks.buttons).toHaveLength(4)
    for (const button of mocks.buttons) {
      expect(button['aria-disabled']).toBe(true)
      expect(button).not.toHaveProperty('disabled')
    }
    expect(markup).not.toContain('disabled=""')
    for (let index = 0; index < mocks.buttons.length; index += 1) {
      ;(mocks.buttons[index]?.onClick as (() => void) | undefined)?.()
    }
    expect(onNewSite).not.toHaveBeenCalled()
    expect(onNewAccount).not.toHaveBeenCalled()
    // 保存中已有下拉仍保持可操作（与原行为一致）。
    expect(mocks.selects.map((select) => select.disabled)).toEqual([
      undefined,
      false,
      undefined,
      false,
    ])
  })

  it('retries only the failed candidate queries from the merged bar', () => {
    mocks.sitesError = true
    mocks.accountsError = true
    renderFields()

    expect(mocks.errorRows).toHaveLength(1)
    mocks.errorRows[0]?.onRetry?.()
    expect(mocks.sitesRefetch).toHaveBeenCalledTimes(1)
    expect(mocks.accountsRefetch).toHaveBeenCalledTimes(1)
  })

  it('retries only the site query when only site candidates fail', () => {
    mocks.sitesError = true
    renderFields()

    expect(mocks.errorRows).toHaveLength(1)
    expect(mocks.errorRows[0]).toMatchObject({
      variant: 'compact',
      title: '站点候选加载失败。',
    })
    mocks.errorRows[0]?.onRetry?.()
    expect(mocks.sitesRefetch).toHaveBeenCalledTimes(1)
    expect(mocks.accountsRefetch).not.toHaveBeenCalled()
  })

  it('retries only the account query when only account candidates fail', () => {
    mocks.accountsError = true
    renderFields()

    expect(mocks.errorRows).toHaveLength(1)
    expect(mocks.errorRows[0]).toMatchObject({
      variant: 'compact',
      title: '账号候选加载失败。',
    })
    mocks.errorRows[0]?.onRetry?.()
    expect(mocks.sitesRefetch).not.toHaveBeenCalled()
    expect(mocks.accountsRefetch).toHaveBeenCalledTimes(1)
  })
})
