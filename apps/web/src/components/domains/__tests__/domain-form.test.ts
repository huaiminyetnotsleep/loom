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
  planDomainSubmit,
  withCreatedSiteLink,
  withFeeAmount,
  withFeeCurrency,
  withLinkAccountId,
  withLinkSiteId,
} from '../domain-form'
import type { DomainFormValues, DomainSubmitPlan } from '../domain-form'
import { resolveSiteCandidates } from '../domain-link-candidates'

const defaultFeeValues = {
  isFree: false,
  purchaseAmount: '',
  purchaseCurrency: 'USD',
  renewalAmount: '',
  renewalCurrency: 'USD',
  renewalCurrencyTouched: false,
} as const

const emptyFeeInput = {
  is_free: false,
  purchase_amount: null,
  purchase_currency: null,
  renewal_amount: null,
  renewal_currency: null,
}

function validInput(plan: DomainSubmitPlan) {
  if (plan.kind !== 'valid') throw new Error(`expected valid plan, got ${plan.kind}`)
  return plan.input
}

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

describe('planDomainSubmit', () => {
  it('trims notes and carries the empty fee fields on a plain submit', () => {
    expect(
      validInput(
        planDomainSubmit({
          ...defaultFeeValues,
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
      ),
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
      ...emptyFeeInput,
    })
  })

  it('converts empty or whitespace-only notes to null', () => {
    const values: DomainFormValues = {
      ...defaultFeeValues,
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
    }
    expect(validInput(planDomainSubmit(values))).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      registered_on: null,
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      tags: [],
      notes: null,
      ...emptyFeeInput,
    })
    expect(validInput(planDomainSubmit({ ...values, notes: '   ' }))).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      registered_on: null,
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      tags: [],
      notes: null,
      ...emptyFeeInput,
    })
  })

  it('passes name and date through unchanged', () => {
    expect(
      validInput(
        planDomainSubmit({
          ...defaultFeeValues,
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
      ),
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
      ...emptyFeeInput,
    })
  })

  it('carries the selected link ids into the request body', () => {
    expect(
      planDomainSubmit({
        ...defaultFeeValues,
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
      kind: 'valid',
      input: {
        registrar_site_id: 3,
        registrar_account_id: 7,
        dns_site_id: null,
        dns_account_id: null,
      },
    })
  })

  const baseValues: DomainFormValues = {
    ...defaultFeeValues,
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
  }

  it('sends all four fee fields as null when free, even with drafts in the form', () => {
    const input = validInput(
      planDomainSubmit({
        ...baseValues,
        isFree: true,
        purchaseAmount: '12.34',
        purchaseCurrency: 'EUR',
        renewalAmount: '1500',
        renewalCurrency: 'JPY',
      }),
    )

    expect(input).toMatchObject({
      is_free: true,
      purchase_amount: null,
      purchase_currency: null,
      renewal_amount: null,
      renewal_currency: null,
    })
  })

  it('keeps is_free false explicitly and drops currencies without amounts', () => {
    expect(
      validInput(
        planDomainSubmit({
          ...baseValues,
          purchaseCurrency: 'EUR',
          renewalCurrency: 'JPY',
        }),
      ),
    ).toMatchObject(emptyFeeInput)
  })

  it('converts only the filled fee group and leaves the other pair null', () => {
    expect(
      validInput(
        planDomainSubmit({
          ...baseValues,
          purchaseAmount: ' 10.44 ',
          purchaseCurrency: 'EUR',
          renewalCurrency: 'JPY',
        }),
      ),
    ).toMatchObject({
      is_free: false,
      purchase_amount: 1044,
      purchase_currency: 'EUR',
      renewal_amount: null,
      renewal_currency: null,
    })

    expect(
      validInput(
        planDomainSubmit({
          ...baseValues,
          purchaseCurrency: 'EUR',
          renewalAmount: '1500',
          renewalCurrency: 'JPY',
        }),
      ),
    ).toMatchObject({
      is_free: false,
      purchase_amount: null,
      purchase_currency: null,
      renewal_amount: 1500,
      renewal_currency: 'JPY',
    })
  })

  it('converts both filled groups using their own currencies', () => {
    expect(
      validInput(
        planDomainSubmit({
          ...baseValues,
          purchaseAmount: '68',
          purchaseCurrency: 'USD',
          renewalAmount: '1500',
          renewalCurrency: 'JPY',
        }),
      ),
    ).toMatchObject({
      is_free: false,
      purchase_amount: 6800,
      purchase_currency: 'USD',
      renewal_amount: 1500,
      renewal_currency: 'JPY',
    })
  })

  it('returns field errors instead of a request body when an amount is invalid', () => {
    expect(
      planDomainSubmit({
        ...baseValues,
        purchaseAmount: '10.444',
        purchaseCurrency: 'USD',
        renewalAmount: 'abc',
        renewalCurrency: 'EUR',
      }),
    ).toEqual({
      kind: 'invalid',
      errors: {
        purchase: '最多保留 2 位小数',
        renewal: '请输入有效的金额，例如 10.44',
      },
    })

    expect(
      planDomainSubmit({
        ...baseValues,
        renewalAmount: '12.5',
        renewalCurrency: 'JPY',
      }),
    ).toEqual({
      kind: 'invalid',
      errors: { renewal: '日元金额不能有小数' },
    })
  })

  it('does not validate hidden fee drafts while free', () => {
    expect(
      planDomainSubmit({
        ...baseValues,
        isFree: true,
        purchaseAmount: 'not a number',
        renewalAmount: '12.345',
      }),
    ).toMatchObject({ kind: 'valid', input: { is_free: true } })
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
      ...defaultFeeValues,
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
      ...defaultFeeValues,
    })
  })

  it('copies name, dates, free flag and link ids from the template and leaves tags, notes and amounts empty', () => {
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
      ...defaultFeeValues,
    })
    expect(initialFormValues(null, { ...template, is_free: true })).toEqual({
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
      ...defaultFeeValues,
      isFree: true,
    })
  })

  it('loads saved purchase and renewal amounts formatted with their currencies when editing', () => {
    expect(
      initialFormValues({
        ...template,
        purchase_amount: 6800,
        purchase_currency: 'USD',
        renewal_amount: 1500,
        renewal_currency: 'JPY',
      }),
    ).toMatchObject({
      isFree: false,
      purchaseAmount: '68.00',
      purchaseCurrency: 'USD',
      renewalAmount: '1500',
      renewalCurrency: 'JPY',
      renewalCurrencyTouched: false,
    })
  })

  it('formats an amount whose currency is missing with the default currency', () => {
    expect(
      initialFormValues({
        ...template,
        purchase_amount: 1044,
        purchase_currency: null,
        renewal_amount: 1500,
        renewal_currency: null,
      }),
    ).toMatchObject({
      purchaseAmount: '10.44',
      purchaseCurrency: 'USD',
      renewalAmount: '15.00',
      renewalCurrency: 'USD',
    })
  })

  it('does not load amounts for a free record even if the record carries them', () => {
    expect(
      initialFormValues({
        ...template,
        is_free: true,
        purchase_amount: 6800,
        purchase_currency: 'EUR',
        renewal_amount: 1500,
        renewal_currency: 'JPY',
      }),
    ).toMatchObject({
      isFree: true,
      purchaseAmount: '',
      purchaseCurrency: 'USD',
      renewalAmount: '',
      renewalCurrency: 'USD',
      renewalCurrencyTouched: false,
    })
  })

  it('leaves template amounts empty and resets currencies to the default when creating from a template', () => {
    expect(
      initialFormValues(null, {
        ...template,
        is_free: false,
        purchase_amount: 6800,
        purchase_currency: 'EUR',
        renewal_amount: 1500,
        renewal_currency: 'JPY',
      }),
    ).toMatchObject({
      isFree: false,
      purchaseAmount: '',
      purchaseCurrency: 'USD',
      renewalAmount: '',
      renewalCurrency: 'USD',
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
      ...defaultFeeValues,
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
      ...defaultFeeValues,
    })
  })
})

describe('withFeeAmount and withFeeCurrency', () => {
  const values: DomainFormValues = {
    ...defaultFeeValues,
    name: 'example.com',
    expiresOn: '2027-01-31',
    registeredOn: '',
    registrarSiteId: null,
    registrarAccountId: null,
    dnsSiteId: null,
    dnsAccountId: null,
    tags: [],
    tagInput: '',
    notes: '',
  }

  it('updates only the targeted amount draft', () => {
    expect(withFeeAmount(values, 'purchase', '10.4')).toMatchObject({
      purchaseAmount: '10.4',
      renewalAmount: '',
    })
    expect(withFeeAmount(values, 'renewal', '1500')).toMatchObject({
      purchaseAmount: '',
      renewalAmount: '1500',
    })
  })

  it('makes renewal currency follow purchase currency when renewal is empty and untouched', () => {
    expect(withFeeCurrency(values, 'purchase', 'EUR')).toMatchObject({
      purchaseCurrency: 'EUR',
      renewalCurrency: 'EUR',
      renewalCurrencyTouched: false,
    })
    // 续费金额只有空白也视为未填。
    expect(withFeeCurrency({ ...values, renewalAmount: '  ' }, 'purchase', 'JPY')).toMatchObject({
      renewalCurrency: 'JPY',
    })
  })

  it('stops following once renewal has an amount or was manually selected', () => {
    expect(withFeeCurrency({ ...values, renewalAmount: '5' }, 'purchase', 'EUR')).toMatchObject({
      purchaseCurrency: 'EUR',
      renewalCurrency: 'USD',
      renewalCurrencyTouched: false,
    })

    const manuallyChosen = withFeeCurrency(values, 'renewal', 'GBP')
    expect(manuallyChosen).toMatchObject({
      purchaseCurrency: 'USD',
      renewalCurrency: 'GBP',
      renewalCurrencyTouched: true,
    })
    expect(withFeeCurrency(manuallyChosen, 'purchase', 'EUR')).toMatchObject({
      purchaseCurrency: 'EUR',
      renewalCurrency: 'GBP',
      renewalCurrencyTouched: true,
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
    ...defaultFeeValues,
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
    ...defaultFeeValues,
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

  it('submits the filled group together with the untouched draft through planDomainSubmit', () => {
    const next = withCreatedSiteLink({ ...draft, registrarAccountId: null }, 'registrar', 21, [])
    expect(validInput(planDomainSubmit(next))).toEqual({
      name: 'example.com',
      expires_on: '2027-01-31',
      registered_on: '2020-02-01',
      registrar_site_id: 21,
      registrar_account_id: null,
      dns_site_id: 5,
      dns_account_id: 8,
      tags: ['work'],
      notes: '保留的备注',
      ...emptyFeeInput,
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
