import { describe, expect, it } from 'vitest'
import type { AccountRow, SiteListRow, SiteRow } from '@/api'
import { makeAccount } from '@/components/accounts/__tests__/account-fixture'
import {
  resolveAccountCandidates,
  resolveFixedSite,
  resolveLinkSummaries,
  resolveSiteCandidates,
} from '../domain-link-candidates'
import type { CreatedAccountCandidate, CreatedSiteCandidate } from '../domain-link-candidates'

function makeSite(overrides: Partial<SiteRow> = {}): SiteRow {
  return {
    id: 21,
    name: '新站点',
    url: 'https://new.example',
    category: null,
    icon_url: null,
    notes: null,
    is_active: true,
    ...overrides,
  }
}

function makeSiteList(overrides: Partial<SiteListRow> = {}): SiteListRow {
  return { ...makeSite(), account_count: 0, ...overrides }
}

function makeCreatedSite(overrides: Partial<SiteRow> = {}, baseline = 0): CreatedSiteCandidate {
  return { site: makeSite(overrides), tableUpdateCountAtCreation: baseline }
}

function makeCreatedAccount(
  overrides: Partial<AccountRow> = {},
  baseline = 0,
): CreatedAccountCandidate {
  return { account: makeAccount(overrides), tableUpdateCountAtCreation: baseline }
}

describe('resolveSiteCandidates', () => {
  it('returns the table rows unchanged in content when nothing is pending', () => {
    const table = [makeSiteList({ id: 1, name: '已有站点' })]
    const result = resolveSiteCandidates(table, [], 3)

    expect(result).toEqual(table)
    expect(result).not.toBe(table)
  })

  it('appends a newly created site as a list row until an authoritative snapshot lands', () => {
    const table = [makeSiteList({ id: 1, name: '已有站点' })]
    const created = [makeCreatedSite({ id: 21, name: '刚建站点', is_active: true }, 0)]

    // 刷新在途、失败、重试中都保持未成功写入：计数不超过基线时仍展示临时行。
    expect(resolveSiteCandidates(table, created, 0)).toEqual([
      ...table,
      { ...makeSite({ id: 21, name: '刚建站点' }), account_count: 0 },
    ])
    expect(resolveSiteCandidates(table, created, 0)).toHaveLength(2)

    // 创建后的成功刷新让计数超过基线：本地候选退出，只以整表为准。
    expect(resolveSiteCandidates(table, created, 1)).toEqual(table)
  })

  it('prefers the authoritative table row over a local row with the same id and dedupes', () => {
    const table = [makeSiteList({ id: 21, name: '服务端名称', is_active: true })]
    const created = [makeCreatedSite({ id: 21, name: '旧创建名' }, 0)]

    expect(resolveSiteCandidates(table, created, 0)).toEqual(table)
    expect(resolveSiteCandidates(table, created, 1)).toEqual(table)
  })

  it('keeps each creation pending against its own baseline across consecutive creates', () => {
    const first = makeCreatedSite({ id: 21, name: '甲' }, 0)
    const second = makeCreatedSite({ id: 22, name: '乙' }, 1)
    const tableAfterFirst = [makeSiteList({ id: 21, name: '甲' })]

    // 第一次刷新成功（计数 1）：甲的候选退役，乙的基线是 1 仍保持待定。
    expect(resolveSiteCandidates(tableAfterFirst, [first, second], 1)).toEqual([
      ...tableAfterFirst,
      { ...makeSite({ id: 22, name: '乙' }), account_count: 0 },
    ])

    // 第二次刷新成功（计数 2）：乙也退役；若权威结果没有乙则不再复活。
    expect(resolveSiteCandidates(tableAfterFirst, [first, second], 2)).toEqual(tableAfterFirst)
  })

  it('drops a pending row once the table official snapshot no longer contains it', () => {
    const created = [makeCreatedSite({ id: 21, name: '被删除的站点' }, 1)]
    expect(resolveSiteCandidates([], created, 2)).toEqual([])
  })

  it('dedupes repeated pending entries for the same id', () => {
    const created = [
      makeCreatedSite({ id: 21, name: '第一次名称' }, 0),
      makeCreatedSite({ id: 21, name: '第二次名称' }, 0),
    ]
    expect(resolveSiteCandidates([], created, 0)).toEqual([
      { ...makeSite({ id: 21, name: '第一次名称' }), account_count: 0 },
    ])
  })
})

describe('resolveAccountCandidates', () => {
  it('appends pending created accounts with their site associations and drops them after an authoritative refresh', () => {
    const table = [makeAccount({ id: 1, name: '已有账号' })]
    const created = [
      makeCreatedAccount({ id: 21, name: '刚建账号', site_ids: [7], is_active: true }, 0),
    ]

    expect(resolveAccountCandidates(table, created, 0)).toEqual([
      ...table,
      makeAccount({ id: 21, name: '刚建账号', site_ids: [7], is_active: true }),
    ])
    expect(resolveAccountCandidates(table, created, 1)).toEqual(table)
  })

  it('prefers the authoritative table row, including a deactivated or renamed state', () => {
    const table = [makeAccount({ id: 21, name: '服务端名称', is_active: false })]
    const created = [makeCreatedAccount({ id: 21, name: '创建时名称', is_active: true }, 0)]

    expect(resolveAccountCandidates(table, created, 0)).toEqual(table)
  })

  it('tracks consecutive baselines and authoritative deletions independently', () => {
    const first = makeCreatedAccount({ id: 21, name: '甲' }, 0)
    const second = makeCreatedAccount({ id: 22, name: '乙', site_ids: [3] }, 1)
    const tableAfterFirst = [makeAccount({ id: 21, name: '甲' })]

    expect(resolveAccountCandidates(tableAfterFirst, [first, second], 1)).toEqual([
      ...tableAfterFirst,
      makeAccount({ id: 22, name: '乙', site_ids: [3] }),
    ])
    expect(resolveAccountCandidates(tableAfterFirst, [first, second], 2)).toEqual(tableAfterFirst)
  })

  it('keeps inactive rows in the resolved candidates so the caller can annotate them', () => {
    const created = [makeCreatedAccount({ id: 21, name: '停用新账号', is_active: false }, 0)]
    expect(resolveAccountCandidates([], created, 0)).toEqual([
      makeAccount({ id: 21, name: '停用新账号', is_active: false }),
    ])
  })
})

describe('resolveLinkSummaries', () => {
  const baseValues = {
    registrarSiteId: null,
    registrarAccountId: null,
    dnsSiteId: null,
    dnsAccountId: null,
  }
  const source = {
    registrar_site: { id: 5, name: 'Cloudflare' },
    registrar_account: { id: 7, name: '部署机器人', identifier: 'bot@example.com' },
    dns_site: null,
    dns_account: null,
  }

  it('keeps the source summary when it matches the current selection', () => {
    expect(
      resolveLinkSummaries(
        { ...baseValues, registrarSiteId: 5, registrarAccountId: 7 },
        source,
        [],
        [],
      ),
    ).toEqual({
      registrarSite: { id: 5, name: 'Cloudflare' },
      registrarAccount: { id: 7, name: '部署机器人', identifier: 'bot@example.com' },
      dnsSite: null,
      dnsAccount: null,
    })
  })

  it('uses new-site and new-account candidates as summaries when no source summary matches', () => {
    const sites = [makeSiteList({ id: 21, name: '刚建站点' })]
    const accounts = [makeAccount({ id: 31, name: null, identifier: 'new@example.com' })]

    expect(
      resolveLinkSummaries(
        { ...baseValues, registrarSiteId: 21, dnsAccountId: 31 },
        source,
        sites,
        accounts,
      ),
    ).toMatchObject({
      registrarSite: { id: 21, name: '刚建站点' },
      dnsAccount: { id: 31, name: null, identifier: 'new@example.com' },
    })
  })

  it('does not leak a mismatched source summary for an unknown selection', () => {
    const resolved = resolveLinkSummaries(
      { ...baseValues, registrarSiteId: 99, registrarAccountId: 99 },
      source,
      [],
      [],
    )
    expect(resolved.registrarSite).toBeNull()
    expect(resolved.registrarAccount).toBeNull()
  })

  it('handles new forms without any source summary', () => {
    expect(resolveLinkSummaries(baseValues, null, [], [])).toEqual({
      registrarSite: null,
      registrarAccount: null,
      dnsSite: null,
      dnsAccount: null,
    })
  })
})

describe('resolveFixedSite', () => {
  it('returns null when the group has no selected site', () => {
    expect(resolveFixedSite(null, [], null)).toBeNull()
  })

  it('prefers the known site name, including a pending created site', () => {
    expect(resolveFixedSite(21, [makeSiteList({ id: 21, name: '刚建站点' })], null)).toEqual({
      id: 21,
      name: '刚建站点',
    })
  })

  it('falls back to the matching source summary name while candidates are unavailable', () => {
    expect(resolveFixedSite(5, [], { id: 5, name: 'Cloudflare' })).toEqual({
      id: 5,
      name: 'Cloudflare',
    })
    // 概要不匹配时不能把别的站点名套在当前站点上。
    expect(resolveFixedSite(5, [], { id: 6, name: '别的站点' })).toEqual({ id: 5 })
  })

  it('omits the name when neither candidates nor summary know the id', () => {
    expect(resolveFixedSite(5, [], null)).toEqual({ id: 5 })
  })
})
