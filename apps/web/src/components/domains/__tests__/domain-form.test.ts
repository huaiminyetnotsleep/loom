import { describe, expect, it } from 'vitest'
import type { DomainRow } from '@/api'
import { splitTagInput } from '@/components/shared/tag-input'
import {
  addTag,
  canQuickCreateAccount,
  initialFormValues,
  isSelectedSiteDeleted,
  keepAccountAfterSiteChange,
  normalizeDomainTags,
  toDomainInput,
  withCreatedSiteLink,
  withLinkAccountId,
  withLinkSiteId,
} from '../domain-form'
import type { DomainFormValues } from '../domain-form'
import { resolveSiteCandidates } from '../domain-link-candidates'

describe('tag input helpers', () => {
  it('normalizes ASCII case, trims, deduplicates, and preserves CJK', () => {
    expect(normalizeDomainTags([' Main ', 'MAIN', '中文'])).toEqual({
      tags: ['main', '中文'],
      error: null,
    })
  })

  it('reports invalid tags and splits comma-confirmed input', () => {
    expect(normalizeDomainTags(['x'.repeat(21)]).error).toContain('20')
    expect(
      normalizeDomainTags(Array.from({ length: 11 }, (_, index) => `t${index}`)).error,
    ).toContain('10')
    expect(splitTagInput('one，two,unfinished')).toEqual({
      confirmed: ['one', 'two'],
      remainder: 'unfinished',
    })
    expect(addTag(['one'], 'ONE')).toEqual({ tags: ['one'], error: null })
  })
})

describe('toDomainInput', () => {
  it('trims notes', () => {
    expect(
      toDomainInput({
        name: 'Example.com',
        expiresOn: '2026-01-31',
        registeredOn: '2020-02-01',
        registrarSiteId: null,
        registrarAccountId: null,
        dnsSiteId: null,
        dnsAccountId: null,
        tags: ['personal'],
        tagInput: '',
        notes: '  在 Namecheap 续费  ',
      }),
    ).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      registered_on: '2020-02-01',
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      tags: ['personal'],
      notes: '在 Namecheap 续费',
    })
  })

  it('converts empty or whitespace-only notes to null', () => {
    expect(
      toDomainInput({
        name: 'Example.com',
        expiresOn: '2026-01-31',
        registeredOn: '',
        registrarSiteId: null,
        registrarAccountId: null,
        dnsSiteId: null,
        dnsAccountId: null,
        tags: [],
        tagInput: '',
        notes: '',
      }),
    ).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      registered_on: null,
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      tags: [],
      notes: null,
    })
    expect(
      toDomainInput({
        name: 'Example.com',
        expiresOn: '2026-01-31',
        registeredOn: '',
        registrarSiteId: null,
        registrarAccountId: null,
        dnsSiteId: null,
        dnsAccountId: null,
        tags: [],
        tagInput: '',
        notes: '   ',
      }),
    ).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      registered_on: null,
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      tags: [],
      notes: null,
    })
  })

  it('passes name and date through unchanged', () => {
    expect(
      toDomainInput({
        name: ' Example.com ',
        expiresOn: '2026-01-31',
        registeredOn: '',
        registrarSiteId: null,
        registrarAccountId: null,
        dnsSiteId: null,
        dnsAccountId: null,
        tags: [],
        tagInput: '',
        notes: 'n',
      }),
    ).toEqual({
      name: ' Example.com ',
      expires_on: '2026-01-31',
      registered_on: null,
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      tags: [],
      notes: 'n',
    })
  })

  it('carries the selected link ids into the request body', () => {
    expect(
      toDomainInput({
        name: 'Example.com',
        expiresOn: '2026-01-31',
        registeredOn: '',
        registrarSiteId: 3,
        registrarAccountId: 7,
        dnsSiteId: null,
        dnsAccountId: null,
        tags: [],
        tagInput: '',
        notes: '',
      }),
    ).toMatchObject({
      registrar_site_id: 3,
      registrar_account_id: 7,
      dns_site_id: null,
      dns_account_id: null,
    })
  })
})

describe('initialFormValues', () => {
  const template: DomainRow = {
    id: 1,
    name: 'example.com',
    expires_on: '2027-01-31',
    registered_on: '2020-02-01',
    tags: ['personal'],
    notes: '在 Namecheap 续费',
    registrar_site_id: 3,
    registrar_account_id: 7,
    dns_site_id: null,
    dns_account_id: null,
    is_free: false,
    purchase_amount: null,
    purchase_currency: null,
    renewal_amount: null,
    renewal_currency: null,
    registrar_site: { id: 3, name: 'Namecheap' },
    registrar_account: { id: 7, name: '主账号', identifier: 'ops@example.com' },
    dns_site: null,
    dns_account: null,
    status: 'active',
  }

  it('returns empty values for a plain create', () => {
    expect(initialFormValues()).toEqual({
      name: '',
      expiresOn: '',
      registeredOn: '',
      registrarSiteId: null,
      registrarAccountId: null,
      dnsSiteId: null,
      dnsAccountId: null,
      tags: [],
      tagInput: '',
      notes: '',
    })
  })

  it('takes the current values when editing', () => {
    expect(initialFormValues(template)).toEqual({
      name: 'example.com',
      expiresOn: '2027-01-31',
      registeredOn: '2020-02-01',
      registrarSiteId: 3,
      registrarAccountId: 7,
      dnsSiteId: null,
      dnsAccountId: null,
      tags: ['personal'],
      tagInput: '',
      notes: '在 Namecheap 续费',
    })
  })

  it('copies name, dates and link ids from the template and leaves tags and notes empty', () => {
    expect(initialFormValues(null, template)).toEqual({
      name: 'example.com',
      expiresOn: '2027-01-31',
      registeredOn: '2020-02-01',
      registrarSiteId: 3,
      registrarAccountId: 7,
      dnsSiteId: null,
      dnsAccountId: null,
      tags: [],
      tagInput: '',
      notes: '',
    })
  })

  it('shows template null dates and notes as empty', () => {
    expect(initialFormValues(null, { ...template, registered_on: null, notes: null })).toEqual({
      name: 'example.com',
      expiresOn: '2027-01-31',
      registeredOn: '',
      registrarSiteId: 3,
      registrarAccountId: 7,
      dnsSiteId: null,
      dnsAccountId: null,
      tags: [],
      tagInput: '',
      notes: '',
    })
  })

  it('ignores the template when editing', () => {
    const other = { ...template, id: 2, name: 'other.example' }
    expect(initialFormValues(template, other)).toEqual({
      name: 'example.com',
      expiresOn: '2027-01-31',
      registeredOn: '2020-02-01',
      registrarSiteId: 3,
      registrarAccountId: 7,
      dnsSiteId: null,
      dnsAccountId: null,
      tags: ['personal'],
      tagInput: '',
      notes: '在 Namecheap 续费',
    })
  })
})

describe('keepAccountAfterSiteChange', () => {
  const account = (siteIds: number[]) => ({ site_ids: siteIds })

  it('drops the account when its sites do not include the new one', () => {
    expect(keepAccountAfterSiteChange(account([4, 5]), 3)).toBe(false)
  })

  it('keeps the account when the new site is among its sites', () => {
    expect(keepAccountAfterSiteChange(account([3, 5]), 3)).toBe(true)
  })

  it('keeps an account that belongs to no site regardless of the new site', () => {
    expect(keepAccountAfterSiteChange(account([]), 3)).toBe(true)
  })

  it('always drops the account when the site is cleared back to none', () => {
    expect(keepAccountAfterSiteChange(account([]), null)).toBe(false)
    expect(keepAccountAfterSiteChange(account([3]), null)).toBe(false)
  })

  it('drops an account that is no longer in the candidates', () => {
    expect(keepAccountAfterSiteChange(null, 3)).toBe(false)
  })
})

describe('isSelectedSiteDeleted and canQuickCreateAccount', () => {
  const sites = [{ id: 1 }, { id: 2 }]

  it('treats a selected site as deleted only when candidates are ready and it is missing', () => {
    expect(isSelectedSiteDeleted(sites, 5, true)).toBe(true)
    expect(isSelectedSiteDeleted(sites, 1, true)).toBe(false)
    expect(isSelectedSiteDeleted([], null, true)).toBe(false)
    // 加载中或刷新失败（候选未就绪）一律不算删除。
    expect(isSelectedSiteDeleted([], 5, false)).toBe(false)
  })

  it('does not treat a deactivated site as deleted because the full table still contains it', () => {
    const deactivated = { id: 5, is_active: false }
    expect(isSelectedSiteDeleted([deactivated], 5, true)).toBe(false)
  })

  it('requires a chosen site that is not confirmed deleted for quick-creating an account', () => {
    expect(canQuickCreateAccount(null, sites, true)).toBe(false)
    expect(canQuickCreateAccount(5, sites, true)).toBe(false)
    expect(canQuickCreateAccount(1, sites, true)).toBe(true)
    // 加载中、刷新失败或停用都不拦截快捷新建账号。
    expect(canQuickCreateAccount(5, [], false)).toBe(true)
    const deactivated = { id: 5, is_active: false }
    expect(canQuickCreateAccount(5, [deactivated], true)).toBe(true)
  })

  it('keeps a freshly created site still pending in the merged candidates valid', () => {
    const created = {
      site: {
        id: 21,
        name: '刚建站点',
        url: 'https://new.example',
        category: null,
        icon_url: null,
        notes: null,
        is_active: true,
      },
      tableUpdateCountAtCreation: 0,
    }
    const merged = resolveSiteCandidates([], [created], 0)

    expect(canQuickCreateAccount(21, merged, true)).toBe(true)
    expect(isSelectedSiteDeleted(merged, 21, true)).toBe(false)
  })
})

describe('withLinkSiteId and withLinkAccountId', () => {
  const values: DomainFormValues = {
    name: 'example.com',
    expiresOn: '2027-01-31',
    registeredOn: '',
    registrarSiteId: 3,
    registrarAccountId: 7,
    dnsSiteId: null,
    dnsAccountId: null,
    tags: [],
    tagInput: '',
    notes: '',
  }

  it('updates only the targeted group’s site', () => {
    expect(withLinkSiteId(values, 'registrar', 9)).toMatchObject({
      registrarSiteId: 9,
      registrarAccountId: 7,
      dnsSiteId: null,
    })
    expect(withLinkSiteId(values, 'dns', 5)).toMatchObject({
      dnsSiteId: 5,
      registrarSiteId: 3,
    })
  })

  it('updates only the targeted group’s account', () => {
    expect(withLinkAccountId(values, 'dns', 8)).toMatchObject({
      dnsAccountId: 8,
      dnsSiteId: null,
      registrarAccountId: 7,
    })
    expect(withLinkAccountId(values, 'registrar', null)).toMatchObject({
      registrarAccountId: null,
      dnsAccountId: null,
    })
  })
})

describe('withCreatedSiteLink', () => {
  const draft: DomainFormValues = {
    name: 'example.com',
    expiresOn: '2027-01-31',
    registeredOn: '2020-02-01',
    registrarSiteId: 3,
    registrarAccountId: 7,
    dnsSiteId: 5,
    dnsAccountId: 8,
    tags: ['work'],
    tagInput: '待确认',
    notes: '保留的备注',
  }

  it('fills the registrar group with the new site and preserves every other field', () => {
    const next = withCreatedSiteLink({ ...draft, registrarAccountId: null }, 'registrar', 21, [
      { id: 8, site_ids: [5] },
    ])

    expect(next).toEqual({ ...draft, registrarSiteId: 21, registrarAccountId: null })
  })

  it('fills the DNS group and only clears an incompatible DNS account', () => {
    const next = withCreatedSiteLink(draft, 'dns', 22, [
      { id: 7, site_ids: [3] },
      { id: 8, site_ids: [5] },
    ])

    expect(next).toEqual({ ...draft, dnsSiteId: 22, dnsAccountId: null })
    // 注册商组的选择完全不受影响。
    expect(next.registrarSiteId).toBe(3)
    expect(next.registrarAccountId).toBe(7)
  })

  it('keeps an account bound to the newly created site or bound to no site', () => {
    const compatible = withCreatedSiteLink(draft, 'registrar', 21, [
      { id: 7, site_ids: [21] },
      { id: 8, site_ids: [5] },
    ])
    expect(compatible).toEqual({ ...draft, registrarSiteId: 21, registrarAccountId: 7 })

    const universal = withCreatedSiteLink(draft, 'dns', 22, [
      { id: 7, site_ids: [3] },
      { id: 8, site_ids: [] },
    ])
    expect(universal).toEqual({ ...draft, dnsSiteId: 22, dnsAccountId: 8 })
  })

  it('clears the current group account when it is missing from the candidates', () => {
    const next = withCreatedSiteLink(draft, 'registrar', 21, [{ id: 8, site_ids: [5] }])
    expect(next).toEqual({ ...draft, registrarSiteId: 21, registrarAccountId: null })
  })

  it('submits the filled group through toDomainInput together with the untouched draft', () => {
    const next = withCreatedSiteLink({ ...draft, registrarAccountId: null }, 'registrar', 21, [])
    expect(toDomainInput(next)).toEqual({
      name: 'example.com',
      expires_on: '2027-01-31',
      registered_on: '2020-02-01',
      registrar_site_id: 21,
      registrar_account_id: null,
      dns_site_id: 5,
      dns_account_id: 8,
      tags: ['work'],
      notes: '保留的备注',
    })
  })

  it('keeps both groups independent when account creation fills one group afterwards', () => {
    const afterSite = withCreatedSiteLink(draft, 'registrar', 21, [
      { id: 7, site_ids: [3] },
      { id: 8, site_ids: [5] },
    ])
    const afterAccount = withLinkAccountId(afterSite, 'registrar', 31)
    expect(afterAccount).toMatchObject({
      registrarSiteId: 21,
      registrarAccountId: 31,
      dnsSiteId: 5,
      dnsAccountId: 8,
      name: 'example.com',
      notes: '保留的备注',
    })
  })
})
