import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountRow, DomainRow } from '@/api'
import {
  ACCOUNT_IMPACT_PAGE_SIZE,
  DOMAIN_IMPACT_PAGE_SIZE,
  SITE_IMPACT_ACCOUNT_MISSING_MESSAGE,
  SITE_IMPACT_ROSTER_CHANGED_MESSAGE,
  UNCREATED_SITE_ID,
  accountEditImpactCheckSiteIds,
  checkAccountDomainImpact,
  checkSiteDomainImpact,
  collectDomainAccountImpact,
  domainImpactAccountLabel,
  fetchAllAccountsForImpact,
  fetchAllDomainsForImpact,
} from '../domain-account-impact'

const mocks = vi.hoisted(() => ({
  listDomains: vi.fn(),
  listAccounts: vi.fn(),
  createSite: vi.fn(),
  updateSite: vi.fn(),
  setSiteAccounts: vi.fn(),
  createAccount: vi.fn(),
  updateAccount: vi.fn(),
}))

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    listDomains: mocks.listDomains,
    listAccounts: mocks.listAccounts,
    createSite: mocks.createSite,
    updateSite: mocks.updateSite,
    setSiteAccounts: mocks.setSiteAccounts,
    createAccount: mocks.createAccount,
    updateAccount: mocks.updateAccount,
  }
})

function makeAccount(overrides: Partial<AccountRow> = {}): AccountRow {
  return {
    id: 1,
    name: '工作号',
    identifier: 'work@example.com',
    email: null,
    tags: [],
    site_ids: [],
    sites: [],
    password_location: null,
    notes: null,
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

function makeDomain(overrides: Partial<DomainRow> = {}): DomainRow {
  return {
    id: 1,
    name: 'alpha.example.com',
    expires_on: '2030-01-01',
    notes: null,
    tags: [],
    registered_on: null,
    registrar_site_id: null,
    registrar_account_id: null,
    dns_site_id: null,
    dns_account_id: null,
    is_free: false,
    purchase_amount: null,
    purchase_currency: null,
    renewal_amount: null,
    renewal_currency: null,
    registrar_site: null,
    registrar_account: null,
    dns_site: null,
    dns_account: null,
    status: 'active',
    ...overrides,
  }
}

const work = { id: 1, name: '工作号', identifier: 'work@example.com' }
const personal = { id: 2, name: null, identifier: 'personal@example.com' }
const other = { id: 3, name: '别的号', identifier: 'other@example.com' }

/** 让 listDomains 按页返回给定域名，模拟真实分页接口。 */
function serveDomains(domains: DomainRow[], total = domains.length) {
  mocks.listDomains.mockImplementation(
    async ({ page = 1, pageSize = 20 }: { page?: number; pageSize?: number } = {}) => ({
      domains: domains.slice((page - 1) * pageSize, page * pageSize),
      total,
      page,
      pageSize,
    }),
  )
}

/** 让 listAccounts 按页返回给定账号，模拟真实分页接口。 */
function serveAccounts(accounts: AccountRow[], total = accounts.length) {
  mocks.listAccounts.mockImplementation(
    async ({ page = 1, pageSize = 20 }: { page?: number; pageSize?: number } = {}) => ({
      accounts: accounts.slice((page - 1) * pageSize, page * pageSize),
      total,
      page,
      pageSize,
    }),
  )
}

const expectNoWrites = () => {
  expect(mocks.createSite).not.toHaveBeenCalled()
  expect(mocks.updateSite).not.toHaveBeenCalled()
  expect(mocks.setSiteAccounts).not.toHaveBeenCalled()
  expect(mocks.createAccount).not.toHaveBeenCalled()
  expect(mocks.updateAccount).not.toHaveBeenCalled()
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
})

describe('domainImpactAccountLabel', () => {
  it('shows name with identifier only when they differ and falls back to identifier', () => {
    expect(domainImpactAccountLabel(work)).toBe('工作号（work@example.com）')
    expect(domainImpactAccountLabel(personal)).toBe('personal@example.com')
    expect(
      domainImpactAccountLabel({ id: 4, name: 'same@example.com', identifier: 'same@example.com' }),
    ).toBe('same@example.com')
  })
})

describe('accountEditImpactCheckSiteIds', () => {
  it('requires a check for any non-empty site_ids write, including local additions and reorders', () => {
    expect(accountEditImpactCheckSiteIds([5, 7])).toEqual([5, 7])
    expect(accountEditImpactCheckSiteIds([7, 5])).toEqual([7, 5])
    expect(accountEditImpactCheckSiteIds([5])).toEqual([5])
    // 返回副本，后续修改表单数组不会影响已冻结的检查输入。
    const source = [5, 7]
    const copy = accountEditImpactCheckSiteIds(source)
    source.push(9)
    expect(copy).toEqual([5, 7])
  })

  it('skips when site_ids is not written or clears to an empty set', () => {
    expect(accountEditImpactCheckSiteIds(undefined)).toBeNull()
    expect(accountEditImpactCheckSiteIds([])).toBeNull()
  })
})

describe('collectDomainAccountImpact', () => {
  it('merges both groups of one domain and matches account and site separately for each group', () => {
    const domains: DomainRow[] = [
      makeDomain({
        id: 10,
        name: 'both.example.com',
        registrar_account_id: 1,
        registrar_site_id: 5,
        registrar_account: { ...work, name: '最新工作号' },
        dns_account_id: 2,
        dns_site_id: 7,
        dns_account: personal,
      }),
      makeDomain({
        id: 11,
        name: 'kept.example.com',
        registrar_account_id: 1,
        registrar_site_id: 7,
        registrar_account: work,
        dns_account_id: 2,
        dns_site_id: 5,
        dns_account: personal,
      }),
      makeDomain({
        id: 12,
        name: 'dns-only.example.com',
        dns_account_id: 1,
        dns_site_id: 5,
        dns_account: work,
      }),
      makeDomain({
        id: 13,
        name: 'other-account.example.com',
        registrar_account_id: 3,
        registrar_site_id: 5,
        registrar_account: other,
        dns_account_id: 3,
        dns_site_id: 7,
        dns_account: other,
      }),
    ]

    const impacts = collectDomainAccountImpact(domains, [
      { account: work, newSiteIds: [7] },
      { account: personal, newSiteIds: [5] },
    ])

    expect(impacts).toEqual([
      {
        domainId: 10,
        domainName: 'both.example.com',
        // 展示用最新域名上的账号概要（名称已改），不是打开表单时的旧快照。
        registrarAccount: { ...work, name: '最新工作号' },
        dnsAccount: personal,
      },
      {
        domainId: 12,
        domainName: 'dns-only.example.com',
        registrarAccount: null,
        dnsAccount: work,
      },
    ])
  })

  it('lists a domain once even when the same account is used by both groups', () => {
    const domain = makeDomain({
      id: 20,
      name: 'same-account.example.com',
      registrar_account_id: 1,
      registrar_site_id: 5,
      registrar_account: work,
      dns_account_id: 1,
      dns_site_id: 6,
      dns_account: work,
    })

    expect(collectDomainAccountImpact([domain], [{ account: work, newSiteIds: [9] }])).toEqual([
      {
        domainId: 20,
        domainName: 'same-account.example.com',
        registrarAccount: work,
        dnsAccount: work,
      },
    ])
  })

  it('never clears anything for a new site set that becomes empty (generic account)', () => {
    const domain = makeDomain({
      id: 30,
      name: 'alpha.example.com',
      registrar_account_id: 1,
      registrar_site_id: 5,
      registrar_account: work,
    })

    expect(collectDomainAccountImpact([domain], [{ account: work, newSiteIds: [] }])).toEqual([])
  })

  it('treats a null linked site as outside a non-empty new set, matching the trigger', () => {
    const domain = makeDomain({
      id: 31,
      name: 'null-site.example.com',
      dns_account_id: 1,
      dns_site_id: null,
      dns_account: work,
    })

    expect(collectDomainAccountImpact([domain], [{ account: work, newSiteIds: [5] }])).toEqual([
      {
        domainId: 31,
        domainName: 'null-site.example.com',
        registrarAccount: null,
        dnsAccount: work,
      },
    ])
  })

  it('keeps only the affected group when the other group belongs to an unaffected account', () => {
    const domain = makeDomain({
      id: 32,
      name: 'mixed.example.com',
      registrar_account_id: 1,
      registrar_site_id: 5,
      registrar_account: work,
      dns_account_id: 3,
      dns_site_id: 5,
      dns_account: other,
    })

    expect(collectDomainAccountImpact([domain], [{ account: work, newSiteIds: [9] }])).toEqual([
      {
        domainId: 32,
        domainName: 'mixed.example.com',
        registrarAccount: work,
        dnsAccount: null,
      },
    ])
  })
})

describe('fresh paginated fetchers', () => {
  it('loads every domain page at the server page-size cap and deduplicates by id', async () => {
    const domains = Array.from({ length: 105 }, (_, index) =>
      makeDomain({ id: index + 1, name: `d${index + 1}.example.com` }),
    )
    serveDomains(domains, 105)

    const result = await fetchAllDomainsForImpact()

    expect(result.map((domain) => domain.id)).toHaveLength(105)
    expect(mocks.listDomains).toHaveBeenCalledTimes(2)
    expect(mocks.listDomains).toHaveBeenCalledWith({ page: 1, pageSize: DOMAIN_IMPACT_PAGE_SIZE })
    expect(mocks.listDomains).toHaveBeenCalledWith({ page: 2, pageSize: DOMAIN_IMPACT_PAGE_SIZE })
    expect(DOMAIN_IMPACT_PAGE_SIZE).toBe(100)
  })

  it('loads every account page at the server page-size cap', async () => {
    const accounts = Array.from({ length: 101 }, (_, index) =>
      makeAccount({ id: index + 1, identifier: `a${index + 1}@example.com` }),
    )
    serveAccounts(accounts, 101)

    const result = await fetchAllAccountsForImpact()

    expect(result.map((account) => account.id)).toHaveLength(101)
    expect(mocks.listAccounts).toHaveBeenCalledTimes(2)
    expect(mocks.listAccounts).toHaveBeenCalledWith({ page: 1, pageSize: ACCOUNT_IMPACT_PAGE_SIZE })
    expect(mocks.listAccounts).toHaveBeenCalledWith({ page: 2, pageSize: ACCOUNT_IMPACT_PAGE_SIZE })
    expect(ACCOUNT_IMPACT_PAGE_SIZE).toBe(100)
  })

  it('rejects instead of returning an empty result when any page fails', async () => {
    const failure = new Error('page 2 failed')
    const pageOne = Array.from({ length: 100 }, (_, index) =>
      makeDomain({ id: index + 1, name: `f${index + 1}.example.com` }),
    )
    mocks.listDomains
      .mockResolvedValueOnce({ domains: pageOne, total: 101, page: 1, pageSize: 100 })
      .mockRejectedValueOnce(failure)

    await expect(fetchAllDomainsForImpact()).rejects.toBe(failure)
  })

  it('loads an empty account list with total 0 from a single page', async () => {
    serveAccounts([], 0)

    await expect(fetchAllAccountsForImpact()).resolves.toEqual([])
    expect(mocks.listAccounts).toHaveBeenCalledTimes(1)
  })

  it('loads an empty domain list with total 0 from a single page', async () => {
    serveDomains([], 0)

    await expect(fetchAllDomainsForImpact()).resolves.toEqual([])
    expect(mocks.listDomains).toHaveBeenCalledTimes(1)
  })

  it('rejects an account list whose second page repeats an id (total=101)', async () => {
    const pageOne = Array.from({ length: 100 }, (_, index) =>
      makeAccount({ id: index + 1, identifier: `a${index + 1}@example.com` }),
    )
    mocks.listAccounts.mockImplementation(async ({ page = 1 }: { page?: number } = {}) =>
      page === 1
        ? { accounts: pageOne, total: 101, page: 1, pageSize: 100 }
        : { accounts: [pageOne[99]], total: 101, page: 2, pageSize: 100 },
    )

    await expect(fetchAllAccountsForImpact()).rejects.toThrow()
  })

  it('rejects a domain list whose total grows or shrinks between pages', async () => {
    const pageOne = Array.from({ length: 100 }, (_, index) =>
      makeDomain({ id: index + 1, name: `d${index + 1}.example.com` }),
    )
    for (const changedTotal of [100, 102]) {
      mocks.listDomains.mockImplementation(async ({ page = 1 }: { page?: number } = {}) =>
        page === 1
          ? { domains: pageOne, total: 101, page: 1, pageSize: 100 }
          : {
              domains: [makeDomain({ id: 101, name: 'd101.example.com' })],
              total: changedTotal,
              page: 2,
              pageSize: 100,
            },
      )

      await expect(fetchAllDomainsForImpact()).rejects.toThrow()
    }
  })

  it('rejects an account or domain list with a missing row on a later page', async () => {
    const accountsPage = Array.from({ length: 100 }, (_, index) =>
      makeAccount({ id: index + 1, identifier: `a${index + 1}@example.com` }),
    )
    mocks.listAccounts.mockImplementation(async ({ page = 1 }: { page?: number } = {}) =>
      page === 1
        ? { accounts: accountsPage, total: 101, page: 1, pageSize: 100 }
        : { accounts: [], total: 101, page: 2, pageSize: 100 },
    )
    await expect(fetchAllAccountsForImpact()).rejects.toThrow()

    const domainsPage = Array.from({ length: 100 }, (_, index) =>
      makeDomain({ id: index + 1, name: `d${index + 1}.example.com` }),
    )
    mocks.listDomains.mockImplementation(async ({ page = 1 }: { page?: number } = {}) =>
      page === 1
        ? { domains: domainsPage, total: 101, page: 1, pageSize: 100 }
        : { domains: [], total: 101, page: 2, pageSize: 100 },
    )
    await expect(fetchAllDomainsForImpact()).rejects.toThrow()
  })
})

describe('checkAccountDomainImpact', () => {
  it('skips fetching domains only when the final site set is empty', async () => {
    const account = makeAccount({ site_ids: [5] })

    await expect(checkAccountDomainImpact(account, [])).resolves.toEqual([])
    expect(mocks.listDomains).not.toHaveBeenCalled()
  })

  it('checks a local pure addition by account id against fresh domains (stale snapshot)', async () => {
    // 打开表单时账号只挂站点 5；别处已给它加了站点 6，并有域名的注册商账号挂在站点 6。
    // 本地 [5] → [5, 7] 看似纯新增，实际保存会移除 6 并清空该域名上的注册商账号。
    serveDomains([
      makeDomain({
        id: 61,
        name: 'stale-snapshot.example.com',
        registrar_account_id: 1,
        registrar_site_id: 6,
        registrar_account: work,
      }),
    ])

    const impacts = await checkAccountDomainImpact(makeAccount({ id: 1, site_ids: [5] }), [5, 7])

    expect(impacts).toEqual([
      {
        domainId: 61,
        domainName: 'stale-snapshot.example.com',
        registrarAccount: work,
        dnsAccount: null,
      },
    ])
    expect(mocks.listDomains).toHaveBeenCalledTimes(1)
    expectNoWrites()
  })

  it('still checks a normal pure addition and returns no effects when links stay in the new set', async () => {
    serveDomains([
      makeDomain({
        id: 62,
        name: 'kept.example.com',
        registrar_account_id: 1,
        registrar_site_id: 5,
        registrar_account: work,
      }),
    ])

    await expect(
      checkAccountDomainImpact(makeAccount({ id: 1, site_ids: [5] }), [5, 7]),
    ).resolves.toEqual([])
    expect(mocks.listDomains).toHaveBeenCalledTimes(1)
    expectNoWrites()
  })

  it('checks removals and replacements against the complete fresh domain list across pages', async () => {
    const filler = Array.from({ length: 100 }, (_, index) =>
      makeDomain({ id: index + 1, name: `f${index + 1}.example.com` }),
    )
    const hit = makeDomain({
      id: 101,
      name: 'target.example.com',
      registrar_account_id: 1,
      registrar_site_id: 5,
      registrar_account: work,
    })
    serveDomains([...filler, hit], 101)

    // [5,7] → [7]：挂在站点 5 的注册商账号会被清空。
    const impacts = await checkAccountDomainImpact(makeAccount({ site_ids: [5, 7] }), [7])

    expect(impacts).toEqual([
      { domainId: 101, domainName: 'target.example.com', registrarAccount: work, dnsAccount: null },
    ])
    expect(mocks.listDomains).toHaveBeenCalledTimes(2)
    expect(mocks.listDomains).toHaveBeenCalledWith({ page: 1, pageSize: 100 })
    expect(mocks.listDomains).toHaveBeenCalledWith({ page: 2, pageSize: 100 })
    expectNoWrites()
  })

  it('checks a replacement site list and keeps domains linked to a site in the new set', async () => {
    serveDomains([
      makeDomain({
        id: 40,
        name: 'old-site.example.com',
        registrar_account_id: 1,
        registrar_site_id: 5,
        registrar_account: work,
      }),
      makeDomain({
        id: 41,
        name: 'new-site.example.com',
        registrar_account_id: 1,
        registrar_site_id: 7,
        registrar_account: work,
      }),
    ])

    const impacts = await checkAccountDomainImpact(makeAccount({ site_ids: [5] }), [7])

    expect(impacts.map((impact) => impact.domainId)).toEqual([40])
    expectNoWrites()
  })

  it('treats a generic account gaining its first site as potentially clearing every domain link', async () => {
    serveDomains([
      makeDomain({
        id: 50,
        name: 'elsewhere.example.com',
        registrar_account_id: 1,
        registrar_site_id: 5,
        registrar_account: work,
        dns_account_id: 1,
        dns_site_id: 6,
        dns_account: work,
      }),
      makeDomain({
        id: 51,
        name: 'target-site.example.com',
        registrar_account_id: 1,
        registrar_site_id: 7,
        registrar_account: work,
      }),
    ])

    const impacts = await checkAccountDomainImpact(makeAccount({ site_ids: [] }), [7])

    expect(impacts).toEqual([
      {
        domainId: 50,
        domainName: 'elsewhere.example.com',
        registrarAccount: work,
        dnsAccount: work,
      },
    ])
    expect(mocks.listDomains).toHaveBeenCalledTimes(1)
  })

  it('returns an empty list when the fresh domains contain no affected link', async () => {
    serveDomains([
      makeDomain({
        id: 60,
        name: 'other.example.com',
        registrar_account_id: 3,
        registrar_site_id: 5,
        registrar_account: other,
      }),
    ])

    await expect(checkAccountDomainImpact(makeAccount({ site_ids: [5, 7] }), [7])).resolves.toEqual(
      [],
    )
  })

  it('rejects when fetching domains fails instead of treating the failure as no impact', async () => {
    const failure = new Error('network')
    mocks.listDomains.mockRejectedValueOnce(failure)

    await expect(checkAccountDomainImpact(makeAccount({ site_ids: [5] }), [7])).rejects.toBe(
      failure,
    )
    expectNoWrites()
  })
})

describe('checkSiteDomainImpact', () => {
  it('checks a new site before creation and clears only generic accounts on existing sites', async () => {
    serveAccounts([
      makeAccount({ id: 1, site_ids: [5] }),
      makeAccount({ id: 2, name: null, identifier: 'personal@example.com', site_ids: [] }),
    ])
    serveDomains([
      makeDomain({
        id: 70,
        name: 'generic.example.com',
        registrar_account_id: 2,
        registrar_site_id: 5,
        registrar_account: personal,
        dns_account_id: 2,
        dns_site_id: 6,
        dns_account: personal,
      }),
      makeDomain({
        id: 71,
        name: 'kept.example.com',
        registrar_account_id: 1,
        registrar_site_id: 5,
        registrar_account: work,
      }),
    ])

    const plan = await checkSiteDomainImpact({
      editingSiteId: null,
      baselineAccountIds: [],
      draftAccountIds: [1, 2],
    })

    expect(plan).toEqual({
      kind: 'confirm',
      impacts: [
        {
          domainId: 70,
          domainName: 'generic.example.com',
          registrarAccount: personal,
          dnsAccount: personal,
        },
      ],
    })
    expect(UNCREATED_SITE_ID).toBeLessThanOrEqual(0)
    expect(mocks.listAccounts).toHaveBeenCalledWith({ page: 1, pageSize: 100 })
    expect(mocks.listDomains).toHaveBeenCalledWith({ page: 1, pageSize: 100 })
    // 确认前不得创建站点或写入任何东西。
    expectNoWrites()
  })

  it('does not fetch domains for a new site when no drafted account is generic', async () => {
    serveAccounts([makeAccount({ id: 1, site_ids: [5] })])

    const plan = await checkSiteDomainImpact({
      editingSiteId: null,
      baselineAccountIds: [],
      draftAccountIds: [1],
    })

    expect(plan).toEqual({ kind: 'no_impact' })
    expect(mocks.listAccounts).toHaveBeenCalledTimes(1)
    expect(mocks.listDomains).not.toHaveBeenCalled()
    expectNoWrites()
  })

  it('returns no impact without fetching anything for an unchanged or empty roster', async () => {
    await expect(
      checkSiteDomainImpact({ editingSiteId: null, baselineAccountIds: [], draftAccountIds: [] }),
    ).resolves.toEqual({ kind: 'no_impact' })
    await expect(
      checkSiteDomainImpact({
        editingSiteId: 5,
        baselineAccountIds: [1, 2],
        draftAccountIds: [2, 1],
      }),
    ).resolves.toEqual({ kind: 'no_impact' })
    expect(mocks.listAccounts).not.toHaveBeenCalled()
    expect(mocks.listDomains).not.toHaveBeenCalled()
  })

  it('catches an implicit removal when the server roster changed since the baseline', async () => {
    serveAccounts([
      makeAccount({ id: 1, site_ids: [5] }),
      makeAccount({ id: 2, name: null, identifier: 'personal@example.com', site_ids: [5] }),
    ])

    const plan = await checkSiteDomainImpact({
      editingSiteId: 5,
      baselineAccountIds: [1],
      draftAccountIds: [2],
    })

    expect(plan).toEqual({
      kind: 'blocked',
      reason: 'roster_changed',
      message: SITE_IMPACT_ROSTER_CHANGED_MESSAGE,
    })
    expect(mocks.listAccounts).toHaveBeenCalledTimes(1)
    expect(mocks.listDomains).not.toHaveBeenCalled()
    expectNoWrites()
  })

  it('blocks safely when a drafted account no longer exists in the fresh account list', async () => {
    serveAccounts([makeAccount({ id: 1, site_ids: [5] })])

    const editPlan = await checkSiteDomainImpact({
      editingSiteId: 5,
      baselineAccountIds: [1],
      draftAccountIds: [1, 9],
    })
    expect(editPlan).toEqual({
      kind: 'blocked',
      reason: 'account_missing',
      message: SITE_IMPACT_ACCOUNT_MISSING_MESSAGE,
    })

    const createPlan = await checkSiteDomainImpact({
      editingSiteId: null,
      baselineAccountIds: [],
      draftAccountIds: [9],
    })
    expect(createPlan).toEqual({
      kind: 'blocked',
      reason: 'account_missing',
      message: SITE_IMPACT_ACCOUNT_MISSING_MESSAGE,
    })
    expect(mocks.listDomains).not.toHaveBeenCalled()
    expectNoWrites()
  })

  it('checks removed accounts against their latest site sets and reports only links on the removed site', async () => {
    serveAccounts([
      makeAccount({ id: 1, site_ids: [5, 7] }),
      makeAccount({ id: 2, name: null, identifier: 'personal@example.com', site_ids: [5] }),
    ])
    serveDomains([
      makeDomain({
        id: 80,
        name: 'removed-registrar.example.com',
        registrar_account_id: 1,
        registrar_site_id: 5,
        registrar_account: work,
      }),
      makeDomain({
        id: 81,
        name: 'kept-dns.example.com',
        registrar_account_id: 1,
        registrar_site_id: 7,
        registrar_account: work,
        dns_account_id: 1,
        dns_site_id: 7,
        dns_account: work,
      }),
      makeDomain({
        id: 82,
        name: 'mixed-account.example.com',
        registrar_account_id: 1,
        registrar_site_id: 5,
        registrar_account: work,
        dns_account_id: 1,
        dns_site_id: 7,
        dns_account: work,
      }),
    ])

    // 站点 5 删除账号 1 与 2：账号 1 剩站点 7，账号 2 变成通用账号（无站点）。
    const plan = await checkSiteDomainImpact({
      editingSiteId: 5,
      baselineAccountIds: [1, 2],
      draftAccountIds: [],
    })

    expect(plan).toEqual({
      kind: 'confirm',
      impacts: [
        {
          domainId: 80,
          domainName: 'removed-registrar.example.com',
          registrarAccount: work,
          dnsAccount: null,
        },
        {
          domainId: 82,
          domainName: 'mixed-account.example.com',
          registrarAccount: work,
          dnsAccount: null,
        },
      ],
    })
    expect(mocks.listDomains).toHaveBeenCalledTimes(1)
    expectNoWrites()
  })

  it('does not fetch domains when removing the only site leaves the account generic', async () => {
    serveAccounts([makeAccount({ id: 1, site_ids: [5] })])

    const plan = await checkSiteDomainImpact({
      editingSiteId: 5,
      baselineAccountIds: [1],
      draftAccountIds: [],
    })

    expect(plan).toEqual({ kind: 'no_impact' })
    expect(mocks.listAccounts).toHaveBeenCalledTimes(1)
    expect(mocks.listDomains).not.toHaveBeenCalled()
  })

  it('checks a generic account added to an existing site but preserves domains already on that site', async () => {
    serveAccounts([
      makeAccount({ id: 2, name: null, identifier: 'personal@example.com', site_ids: [] }),
    ])
    serveDomains([
      makeDomain({
        id: 90,
        name: 'already-on-site.example.com',
        registrar_account_id: 2,
        registrar_site_id: 5,
        registrar_account: personal,
      }),
      makeDomain({
        id: 91,
        name: 'other-site-dns.example.com',
        dns_account_id: 2,
        dns_site_id: 6,
        dns_account: personal,
      }),
    ])

    const plan = await checkSiteDomainImpact({
      editingSiteId: 5,
      baselineAccountIds: [],
      draftAccountIds: [2],
    })

    expect(plan).toEqual({
      kind: 'confirm',
      impacts: [
        {
          domainId: 91,
          domainName: 'other-site-dns.example.com',
          registrarAccount: null,
          dnsAccount: personal,
        },
      ],
    })
  })

  it('does not fetch domains when adding an account that already keeps its existing sites', async () => {
    serveAccounts([makeAccount({ id: 1, site_ids: [7] })])

    const plan = await checkSiteDomainImpact({
      editingSiteId: 5,
      baselineAccountIds: [],
      draftAccountIds: [1],
    })

    expect(plan).toEqual({ kind: 'no_impact' })
    expect(mocks.listAccounts).toHaveBeenCalledTimes(1)
    expect(mocks.listDomains).not.toHaveBeenCalled()
  })

  it('merges removals and generic additions across multiple accounts and domains in one check', async () => {
    serveAccounts([
      makeAccount({ id: 1, site_ids: [5, 7] }),
      makeAccount({ id: 2, site_ids: [5] }),
      makeAccount({ id: 3, name: null, identifier: 'personal@example.com', site_ids: [] }),
    ])
    serveDomains([
      makeDomain({
        id: 100,
        name: 'shared.example.com',
        registrar_account_id: 1,
        registrar_site_id: 5,
        registrar_account: work,
        dns_account_id: 3,
        dns_site_id: 7,
        dns_account: personal,
      }),
      makeDomain({
        id: 101,
        name: 'other.example.com',
        registrar_account_id: 3,
        registrar_site_id: 6,
        registrar_account: personal,
      }),
    ])

    const plan = await checkSiteDomainImpact({
      editingSiteId: 5,
      baselineAccountIds: [1, 2],
      draftAccountIds: [3],
    })

    expect(plan).toEqual({
      kind: 'confirm',
      impacts: [
        {
          domainId: 100,
          domainName: 'shared.example.com',
          registrarAccount: work,
          dnsAccount: personal,
        },
        {
          domainId: 101,
          domainName: 'other.example.com',
          registrarAccount: personal,
          dnsAccount: null,
        },
      ],
    })
    expect(mocks.listDomains).toHaveBeenCalledTimes(1)
    expectNoWrites()
  })

  it('does not misreport a nested-created account that is already attached and matches the baseline', async () => {
    serveAccounts([
      makeAccount({ id: 1, site_ids: [5] }),
      makeAccount({ id: 9, name: '新建号', identifier: 'nested@example.com', site_ids: [5] }),
      makeAccount({ id: 3, name: null, identifier: 'personal@example.com', site_ids: [] }),
    ])
    serveDomains([
      makeDomain({
        id: 110,
        name: 'nested.example.com',
        registrar_account_id: 9,
        registrar_site_id: 5,
        registrar_account: { id: 9, name: '新建号', identifier: 'nested@example.com' },
      }),
      makeDomain({
        id: 111,
        name: 'new-generic.example.com',
        dns_account_id: 3,
        dns_site_id: 6,
        dns_account: personal,
      }),
    ])

    const plan = await checkSiteDomainImpact({
      editingSiteId: 5,
      baselineAccountIds: [1, 9],
      draftAccountIds: [1, 9, 3],
    })

    expect(plan).toEqual({
      kind: 'confirm',
      impacts: [
        {
          domainId: 111,
          domainName: 'new-generic.example.com',
          registrarAccount: null,
          dnsAccount: personal,
        },
      ],
    })
  })

  it('loads accounts and domains across pages before deciding', async () => {
    const accountFiller = Array.from({ length: 100 }, (_, index) =>
      makeAccount({ id: index + 1, site_ids: [7] }),
    )
    const freshGeneric = makeAccount({
      id: 101,
      name: null,
      identifier: 'page-two@example.com',
      site_ids: [],
    })
    serveAccounts([...accountFiller, freshGeneric], 101)
    const domainFiller = Array.from({ length: 100 }, (_, index) =>
      makeDomain({ id: index + 1, name: `f${index + 1}.example.com` }),
    )
    const hit = makeDomain({
      id: 101,
      name: 'page-two-domain.example.com',
      registrar_account_id: 101,
      registrar_site_id: 6,
      registrar_account: { id: 101, name: null, identifier: 'page-two@example.com' },
    })
    serveDomains([...domainFiller, hit], 101)

    const plan = await checkSiteDomainImpact({
      editingSiteId: null,
      baselineAccountIds: [],
      draftAccountIds: [101],
    })

    expect(plan).toEqual({
      kind: 'confirm',
      impacts: [
        {
          domainId: 101,
          domainName: 'page-two-domain.example.com',
          registrarAccount: { id: 101, name: null, identifier: 'page-two@example.com' },
          dnsAccount: null,
        },
      ],
    })
    expect(mocks.listAccounts).toHaveBeenCalledTimes(2)
    expect(mocks.listDomains).toHaveBeenCalledTimes(2)
  })

  it('rejects when fetching accounts or domains fails instead of treating it as no impact', async () => {
    const accountFailure = new Error('accounts failed')
    mocks.listAccounts.mockRejectedValueOnce(accountFailure)
    await expect(
      checkSiteDomainImpact({ editingSiteId: null, baselineAccountIds: [], draftAccountIds: [2] }),
    ).rejects.toBe(accountFailure)
    expect(mocks.listDomains).not.toHaveBeenCalled()

    serveAccounts([makeAccount({ id: 2, site_ids: [] })])
    const domainFailure = new Error('domains failed')
    mocks.listDomains.mockRejectedValueOnce(domainFailure)
    await expect(
      checkSiteDomainImpact({ editingSiteId: null, baselineAccountIds: [], draftAccountIds: [2] }),
    ).rejects.toBe(domainFailure)
    expectNoWrites()
  })
})
