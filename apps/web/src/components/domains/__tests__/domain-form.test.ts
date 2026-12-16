import { describe, expect, it } from 'vitest'
import type { DomainRow } from '@/api'
import { splitTagInput } from '@/components/shared/tag-input'
import { addTag, initialFormValues, normalizeDomainTags, toDomainInput } from '../domain-form'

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
        tags: ['personal'],
        tagInput: '',
        notes: '  在 Namecheap 续费  ',
      }),
    ).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      registered_on: '2020-02-01',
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
        tags: [],
        tagInput: '',
        notes: '',
      }),
    ).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      registered_on: null,
      tags: [],
      notes: null,
    })
    expect(
      toDomainInput({
        name: 'Example.com',
        expiresOn: '2026-01-31',
        registeredOn: '',
        tags: [],
        tagInput: '',
        notes: '   ',
      }),
    ).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      registered_on: null,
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
        tags: [],
        tagInput: '',
        notes: 'n',
      }),
    ).toEqual({
      name: ' Example.com ',
      expires_on: '2026-01-31',
      registered_on: null,
      tags: [],
      notes: 'n',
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
    registrar_site_id: null,
    registrar_account_id: null,
    dns_site_id: null,
    dns_account_id: null,
    registrar_site: null,
    registrar_account: null,
    dns_site: null,
    dns_account: null,
    status: 'active',
  }

  it('returns empty values for a plain create', () => {
    expect(initialFormValues()).toEqual({
      name: '',
      expiresOn: '',
      registeredOn: '',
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
      tags: ['personal'],
      tagInput: '',
      notes: '在 Namecheap 续费',
    })
  })

  it('copies name and dates from the template and leaves tags and notes empty', () => {
    expect(initialFormValues(null, template)).toEqual({
      name: 'example.com',
      expiresOn: '2027-01-31',
      registeredOn: '2020-02-01',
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
      tags: ['personal'],
      tagInput: '',
      notes: '在 Namecheap 续费',
    })
  })
})
