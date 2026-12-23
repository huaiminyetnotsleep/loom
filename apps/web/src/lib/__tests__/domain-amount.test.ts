import { describe, expect, it } from 'vitest'
import { DOMAIN_AMOUNT_MAX, DOMAIN_CURRENCIES } from '@loom/contracts/domains'
import {
  DOMAIN_CURRENCY_NAMES,
  formatDomainAmountInput,
  isDomainCurrency,
  parseDomainAmount,
} from '../domain-amount'

describe('DOMAIN_CURRENCY_NAMES', () => {
  it('names all ten supported currencies in Chinese', () => {
    expect(
      DOMAIN_CURRENCIES.map((currency) => `${currency} ${DOMAIN_CURRENCY_NAMES[currency]}`),
    ).toEqual([
      'CNY 人民币',
      'USD 美元',
      'HKD 港币',
      'EUR 欧元',
      'GBP 英镑',
      'SGD 新加坡元',
      'AUD 澳大利亚元',
      'CAD 加拿大元',
      'TWD 新台币',
      'JPY 日元',
    ])
  })
})

describe('isDomainCurrency', () => {
  it('accepts supported codes and rejects anything else', () => {
    expect(isDomainCurrency('USD')).toBe(true)
    expect(isDomainCurrency('JPY')).toBe(true)
    expect(isDomainCurrency('usd')).toBe(false)
    expect(isDomainCurrency('XXX')).toBe(false)
  })
})

describe('parseDomainAmount', () => {
  it('treats empty and whitespace-only input as not filled', () => {
    expect(parseDomainAmount('', 'USD')).toEqual({ ok: true, amount: null })
    expect(parseDomainAmount('   ', 'JPY')).toEqual({ ok: true, amount: null })
  })

  it('converts decimal amounts to minor units without floating point drift', () => {
    expect(parseDomainAmount('10.44', 'USD')).toEqual({ ok: true, amount: 1044 })
    expect(parseDomainAmount('10.4', 'USD')).toEqual({ ok: true, amount: 1040 })
    expect(parseDomainAmount('10', 'USD')).toEqual({ ok: true, amount: 1000 })
    expect(parseDomainAmount('0', 'USD')).toEqual({ ok: true, amount: 0 })
    expect(parseDomainAmount('0012.5', 'USD')).toEqual({ ok: true, amount: 1250 })
    expect(parseDomainAmount(' 68.00 ', 'EUR')).toEqual({ ok: true, amount: 6800 })
    expect(parseDomainAmount('1500', 'JPY')).toEqual({ ok: true, amount: 1500 })
  })

  it('rejects malformed amounts with the format hint', () => {
    const expected = { ok: false, error: '请输入有效的金额，例如 10.44' }
    for (const input of [
      '-1',
      '+1',
      '1,000',
      '1 000',
      '1e3',
      '1.2.3',
      '.5',
      '10.',
      'abc',
      '1.2a',
      '１２',
    ]) {
      expect(parseDomainAmount(input, 'USD')).toEqual(expected)
    }
  })

  it('rejects too many decimals instead of rounding', () => {
    expect(parseDomainAmount('10.444', 'USD')).toEqual({ ok: false, error: '最多保留 2 位小数' })
    expect(parseDomainAmount('1500.5', 'JPY')).toEqual({ ok: false, error: '日元金额不能有小数' })
    expect(parseDomainAmount('1500.00', 'JPY')).toEqual({ ok: false, error: '日元金额不能有小数' })
  })

  it('accepts the maximum and rejects amounts above it', () => {
    expect(parseDomainAmount('100000000', 'USD')).toEqual({ ok: true, amount: DOMAIN_AMOUNT_MAX })
    expect(parseDomainAmount('100000000.01', 'USD')).toEqual({
      ok: false,
      error: '金额超出允许的范围',
    })
    expect(parseDomainAmount('10000000001', 'JPY')).toEqual({
      ok: false,
      error: '金额超出允许的范围',
    })
    expect(parseDomainAmount('9'.repeat(40), 'USD')).toEqual({
      ok: false,
      error: '金额超出允许的范围',
    })
  })
})

describe('formatDomainAmountInput', () => {
  it('pads minor units to the currency decimals and leaves JPY integer', () => {
    expect(formatDomainAmountInput(6800, 'USD')).toBe('68.00')
    expect(formatDomainAmountInput(1044, 'USD')).toBe('10.44')
    expect(formatDomainAmountInput(1000, 'USD')).toBe('10.00')
    expect(formatDomainAmountInput(5, 'USD')).toBe('0.05')
    expect(formatDomainAmountInput(1500, 'JPY')).toBe('1500')
  })

  it('round-trips through parseDomainAmount', () => {
    for (const [amount, currency] of [
      [6800, 'USD'],
      [1044, 'EUR'],
      [0, 'CNY'],
      [1500, 'JPY'],
    ] as const) {
      expect(parseDomainAmount(formatDomainAmountInput(amount, currency), currency)).toEqual({
        ok: true,
        amount,
      })
    }
  })
})
