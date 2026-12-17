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
  refetch: vi.fn(),
  // 按渲染顺序捕获的下拉替身 props：注册商站点、注册商账号、DNS 站点、DNS 账号。
  selects: [] as Record<string, unknown>[],
}))

vi.mock('@/components/sites/use-site-all', () => ({
  useSiteAllSites: () => ({
    data:
      mocks.sitesPending || mocks.sitesError
        ? undefined
        : { sites: mocks.sites, total: mocks.sites.length },
    isError: mocks.sitesError,
    refetch: mocks.refetch,
  }),
}))

vi.mock('@/components/accounts/use-account-all', () => ({
  useAccountAllAccounts: () => ({
    data:
      mocks.accountsPending || mocks.accountsError
        ? undefined
        : { rows: mocks.accounts, total: mocks.accounts.length },
    isError: mocks.accountsError,
    refetch: mocks.refetch,
  }),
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
  return renderToStaticMarkup(
    <DomainLinkFields
      open
      values={values}
      summaries={noSummaries}
      errors={{}}
      onSiteChange={vi.fn()}
      onAccountChange={vi.fn()}
      {...overrides}
    />,
  )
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
  beforeEach(() => {
    mocks.sites = []
    mocks.sitesPending = false
    mocks.sitesError = false
    mocks.accounts = []
    mocks.accountsPending = false
    mocks.accountsError = false
    mocks.selects = []
  })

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

  it('offers retry rows when the candidate queries fail', () => {
    mocks.sitesError = true
    mocks.accountsError = true
    const markup = renderFields()

    expect(markup).toContain('站点候选加载失败。')
    expect(markup).toContain('账号候选加载失败。')
    expect(markup).toContain('重试')
  })

  it('does not render the error rows when candidates load fine', () => {
    const markup = renderFields()
    expect(markup).not.toContain('候选加载失败')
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
  beforeEach(() => {
    mocks.sites = []
    mocks.sitesPending = false
    mocks.sitesError = false
    mocks.accounts = []
    mocks.accountsPending = false
    mocks.accountsError = false
    mocks.selects = []
  })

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
