import { describe, expect, it } from 'vitest'
import { toDomainInput } from './domain-form'

describe('toDomainInput', () => {
  it('trims notes', () => {
    expect(
      toDomainInput({
        name: 'Example.com',
        expiresOn: '2026-01-31',
        notes: '  在 Namecheap 续费  ',
      }),
    ).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      notes: '在 Namecheap 续费',
    })
  })

  it('converts empty or whitespace-only notes to null', () => {
    expect(toDomainInput({ name: 'Example.com', expiresOn: '2026-01-31', notes: '' })).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      notes: null,
    })
    expect(toDomainInput({ name: 'Example.com', expiresOn: '2026-01-31', notes: '   ' })).toEqual({
      name: 'Example.com',
      expires_on: '2026-01-31',
      notes: null,
    })
  })

  it('passes name and date through unchanged', () => {
    expect(toDomainInput({ name: ' Example.com ', expiresOn: '2026-01-31', notes: 'n' })).toEqual({
      name: ' Example.com ',
      expires_on: '2026-01-31',
      notes: 'n',
    })
  })
})
