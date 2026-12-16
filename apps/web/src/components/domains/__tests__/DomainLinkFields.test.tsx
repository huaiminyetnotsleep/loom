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
  // 按渲染顺序捕获的下拉根替身 props：注册商站点、注册商账号、DNS 站点、DNS 账号。
  selects: [] as Record<string, unknown>[],
  // 按触发器 id 捕获的触发器替身 props。
  triggers: {} as Record<string, Record<string, unknown> | undefined>,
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

// Radix 的下拉选项挂在 Portal 里，静态标记看不到，交互也驱动不了；用带 context 的
// 透传替身展开结构：根替身按渲染顺序记录 props（供用例直接驱动 onValueChange），
// 根上的 disabled 经 context 转发到触发器，触发器替身另按 id 记录 props 供 aria 断言。
vi.mock('@/components/ui/select', async () => {
  const { createContext, useContext } = await import('react')
  const DisabledContext = createContext(false)
  return {
    Select: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
      mocks.selects.push(props)
      return (
        <DisabledContext.Provider value={props.disabled === true}>
          <div>{children}</div>
        </DisabledContext.Provider>
      )
    },
    SelectTrigger: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
      const disabled = useContext(DisabledContext)
      if (typeof props.id === 'string') mocks.triggers[props.id] = props
      return (
        <button type="button" {...props} disabled={disabled}>
          {children}
        </button>
      )
    },
    SelectValue: () => null,
    SelectContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    SelectItem: ({ children, value }: { children?: ReactNode; value?: string }) => (
      <div data-value={value}>{children}</div>
    ),
  }
})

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
    mocks.triggers = {}
  })

  it('names all four dropdowns and renders both groups in order', () => {
    const markup = renderFields()

    expect(markup).toContain('注册商')
    expect(markup).toContain('DNS')
    expect(markup).toContain('aria-label="注册商站点"')
    // 没选站点时账号下拉的可读名称带上原因：读屏只读 aria-label。
    expect(markup).toContain('aria-label="注册商账号，先选站点"')
    expect(markup).toContain('aria-label="DNS 站点"')
    expect(markup).toContain('aria-label="DNS 账号，先选站点"')
    const registrarAt = markup.indexOf('aria-label="注册商站点"')
    const dnsAt = markup.indexOf('aria-label="DNS 站点"')
    expect(registrarAt).toBeGreaterThan(-1)
    expect(registrarAt).toBeLessThan(dnsAt)
  })

  it('keeps the enabled account dropdown name free of the pick-a-site reason', () => {
    // 禁用：可读名称带「先选站点」；站点下拉的名称不带后缀。
    renderFields()
    expect(mocks.triggers['domain-form-registrar-account']?.['aria-label']).toBe(
      '注册商账号，先选站点',
    )
    expect(mocks.triggers['domain-form-dns-account']?.['aria-label']).toBe('DNS 账号，先选站点')
    expect(mocks.triggers['domain-form-registrar-site']?.['aria-label']).toBe('注册商站点')

    // 启用：可读名称保持原样。
    renderFields({ values: { ...values, registrarSiteId: 1 } })
    expect(mocks.triggers['domain-form-registrar-account']?.['aria-label']).toBe('注册商账号')
    expect(mocks.triggers['domain-form-dns-account']?.['aria-label']).toBe('DNS 账号，先选站点')
  })

  /** 提取指定 id 的下拉触发器标记，供逐个断言 disabled 与提示。 */
  const triggerOf = (markup: string, id: string) =>
    markup.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0] ?? ''

  it('disables the account dropdown with a hint until its own site is chosen', () => {
    const withoutSite = renderFields()
    for (const id of ['domain-form-registrar-account', 'domain-form-dns-account']) {
      expect(triggerOf(withoutSite, id)).toContain('disabled=""')
    }
    expect(withoutSite).toContain('先选站点')

    // 只选了注册商的站点：注册商账号可用，DNS 账号仍然禁用。
    const withSite = renderFields({ values: { ...values, registrarSiteId: 1 } })
    expect(triggerOf(withSite, 'domain-form-registrar-account')).not.toContain('disabled=""')
    expect(triggerOf(withSite, 'domain-form-dns-account')).toContain('disabled=""')
  })

  it('shows a details message under the matching dropdown with aria-invalid', () => {
    const markup = renderFields({
      errors: { registrar_account_id: '该账号不属于所选站点' },
    })

    expect(markup).toContain('该账号不属于所选站点')
    expect(markup).toContain('aria-invalid="true"')
    expect(markup).toContain('aria-describedby="domain-form-registrar-account-error"')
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
    const markup = renderFields({
      values: { ...values, registrarSiteId: 5, registrarAccountId: 7 },
      summaries: {
        registrarSite: { id: 5, name: 'Cloudflare' },
        registrarAccount: { id: 7, name: '部署机器人', identifier: 'bot@example.com' },
        dnsSite: null,
        dnsAccount: null,
      },
    })

    expect(markup).toContain('data-value="5">Cloudflare<')
    expect(markup).toContain('data-value="7">部署机器人<')
    expect(markup).not.toContain('已停用')
    expect(markup).not.toContain('已删除')
  })

  it('still uses the domain summaries when the candidate queries fail', () => {
    mocks.sitesError = true
    mocks.accountsError = true
    const markup = renderFields({
      values: { ...values, registrarSiteId: 5, registrarAccountId: 7 },
      summaries: {
        registrarSite: { id: 5, name: 'Cloudflare' },
        registrarAccount: { id: 7, name: '部署机器人', identifier: 'bot@example.com' },
        dnsSite: null,
        dnsAccount: null,
      },
    })

    expect(markup).toContain('data-value="5">Cloudflare<')
    expect(markup).toContain('data-value="7">部署机器人<')
    expect(markup).not.toContain('已停用')
    expect(markup).not.toContain('已删除')
  })

  it('marks the selected site as deactivated once candidates load and include it', () => {
    mocks.sites = [{ ...site, id: 5, name: 'Cloudflare', is_active: false }]
    const markup = renderFields({
      values: { ...values, registrarSiteId: 5 },
      summaries: {
        registrarSite: { id: 5, name: 'Cloudflare' },
        registrarAccount: null,
        dnsSite: null,
        dnsAccount: null,
      },
    })

    expect(markup).toContain('data-value="5">Cloudflare（已停用）<')
    expect(markup).not.toContain('已删除')
  })

  it('marks the selected site as deleted once candidates load without it', () => {
    mocks.sites = [site]
    const markup = renderFields({
      values: { ...values, registrarSiteId: 5 },
      summaries: {
        registrarSite: { id: 5, name: 'Cloudflare' },
        registrarAccount: null,
        dnsSite: null,
        dnsAccount: null,
      },
    })

    expect(markup).toContain('data-value="5">Cloudflare（已删除）<')
    expect(markup).not.toContain('已停用')
  })

  it('marks the selected account as deleted once candidates load without it', () => {
    mocks.sites = [site]
    mocks.accounts = [makeAccount({ id: 7, site_ids: [1] })]
    const markup = renderFields({
      values: { ...values, registrarSiteId: 1, registrarAccountId: 99 },
      summaries: {
        registrarSite: null,
        registrarAccount: { id: 99, name: '旧账号', identifier: 'old@example.com' },
        dnsSite: null,
        dnsAccount: null,
      },
    })

    expect(markup).toContain('data-value="99">旧账号（已删除）<')
    expect(markup).not.toContain('已停用')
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
    mocks.triggers = {}
  })

  /** 按渲染顺序取第 index 个下拉的根替身 props：0 注册商站点、1 注册商账号、2 DNS 站点、3 DNS 账号。 */
  const selectAt = (index: number) => mocks.selects[index]
  /** 取指定下拉根替身的 onValueChange，直接驱动一次用户选择。 */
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
