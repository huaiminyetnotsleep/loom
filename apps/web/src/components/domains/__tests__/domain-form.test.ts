import { describe, expect, it } from 'vitest'
import type { DomainRow } from '@/api'
import { splitTagInput } from '@/components/shared/tag-input'
import {
  addTag,
  initialFormValues,
  keepAccountAfterSiteChange,
  normalizeDomainTags,
  toDomainInput,
  withLinkAccountId,
  withLinkSiteId,
} from '../domain-form'
import type { DomainFormValues } from '../domain-form'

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
