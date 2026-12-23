import { describe, expect, it } from 'vitest'
import { DOMAIN_AMOUNT_MAX, DOMAIN_CURRENCIES } from '@loom/contracts/domains'
import {
  DOMAIN_CURRENCY_NAMES,
  DOMAIN_CURRENCY_SYMBOLS,
  formatDomainAmount,
  formatDomainAmountInput,
  isDomainCurrency,
  parseDomainAmount,
  resolveDomainFee,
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

describe('formatDomainAmount', () => {
  it('renders the fixed symbol of every supported currency', () => {
    const symbolByCurrency = {
      CNY: '¥',
      USD: '$',
      HKD: 'HK$',
      EUR: '€',
      GBP: '£',
      SGD: 'S$',
      AUD: 'A$',
      CAD: 'CA$',
      TWD: 'NT$',
      JPY: 'JP¥',
    }
    expect(DOMAIN_CURRENCY_SYMBOLS).toEqual(symbolByCurrency)
    expect(formatDomainAmount(1044, 'USD')).toBe('$10.44')
    expect(formatDomainAmount(6800, 'CNY')).toBe('¥68.00')
    expect(formatDomainAmount(1500, 'JPY')).toBe('JP¥1,500')
    expect(formatDomainAmount(1500, 'HKD')).toBe('HK$15.00')
    expect(formatDomainAmount(1044, 'EUR')).toBe('€10.44')
    expect(formatDomainAmount(1044, 'GBP')).toBe('£10.44')
    expect(formatDomainAmount(1044, 'SGD')).toBe('S$10.44')
    expect(formatDomainAmount(1044, 'AUD')).toBe('A$10.44')
    expect(formatDomainAmount(1044, 'CAD')).toBe('CA$10.44')
    expect(formatDomainAmount(1044, 'TWD')).toBe('NT$10.44')
  })

  it('uses the currency decimals and groups thousands with commas', () => {
    expect(formatDomainAmount(123450, 'USD')).toBe('$1,234.50')
    expect(formatDomainAmount(100000, 'JPY')).toBe('JP¥100,000')
    expect(formatDomainAmount(1000000, 'USD')).toBe('$10,000.00')
    expect(formatDomainAmount(1000000000, 'USD')).toBe('$10,000,000.00')
  })

  it('handles the carry boundaries between grouped and ungrouped digits', () => {
    expect(formatDomainAmount(99999, 'USD')).toBe('$999.99')
    expect(formatDomainAmount(100000, 'USD')).toBe('$1,000.00')
    expect(formatDomainAmount(99999, 'JPY')).toBe('JP¥99,999')
    expect(formatDomainAmount(100000, 'JPY')).toBe('JP¥100,000')
    expect(formatDomainAmount(999999, 'USD')).toBe('$9,999.99')
    expect(formatDomainAmount(1000000, 'USD')).toBe('$10,000.00')
  })

  it('formats zero as zero with the currency decimals', () => {
    expect(formatDomainAmount(0, 'USD')).toBe('$0.00')
    expect(formatDomainAmount(0, 'CNY')).toBe('¥0.00')
    expect(formatDomainAmount(0, 'JPY')).toBe('JP¥0')
    expect(formatDomainAmount(5, 'USD')).toBe('$0.05')
    expect(formatDomainAmount(5, 'JPY')).toBe('JP¥5')
  })

  it('formats the maximum amount exactly', () => {
    expect(formatDomainAmount(DOMAIN_AMOUNT_MAX, 'USD')).toBe('$100,000,000.00')
    expect(formatDomainAmount(DOMAIN_AMOUNT_MAX, 'JPY')).toBe('JP¥10,000,000,000')
  })

  it('is exact for amounts that are prone to floating point drift', () => {
    expect(formatDomainAmount(1044, 'USD')).toBe('$10.44')
    expect(formatDomainAmount(1005, 'USD')).toBe('$10.05')
    expect(formatDomainAmount(1010, 'USD')).toBe('$10.10')
    expect(formatDomainAmount(9999999999, 'USD')).toBe('$99,999,999.99')
    expect(formatDomainAmount(1, 'USD')).toBe('$0.01')
    expect(formatDomainAmount(9999999999, 'JPY')).toBe('JP¥9,999,999,999')
  })
})

describe('resolveDomainFee', () => {
  const base = {
    is_free: false,
    purchase_amount: null,
    purchase_currency: null,
    renewal_amount: null,
    renewal_currency: null,
  } as const

  it('shows only the free marker even when amounts are present', () => {
    expect(
      resolveDomainFee({
        ...base,
        is_free: true,
        purchase_amount: 1044,
        purchase_currency: 'USD',
        renewal_amount: 1500,
        renewal_currency: 'JPY',
      }),
    ).toEqual({ kind: 'free' })
  })

  it('formats each filled amount with its own currency', () => {
    expect(
      resolveDomainFee({
        ...base,
        purchase_amount: 1044,
        purchase_currency: 'USD',
        renewal_amount: 1500,
        renewal_currency: 'JPY',
      }),
    ).toEqual({ kind: 'paid', purchase: '$10.44', renewal: 'JP¥1,500' })
    expect(resolveDomainFee({ ...base, purchase_amount: 1044, purchase_currency: 'USD' })).toEqual({
      kind: 'paid',
      purchase: '$10.44',
      renewal: null,
    })
    expect(resolveDomainFee({ ...base, renewal_amount: 6800, renewal_currency: 'CNY' })).toEqual({
      kind: 'paid',
      purchase: null,
      renewal: '¥68.00',
    })
  })

  it('treats a paid domain with no amounts as unset', () => {
    expect(resolveDomainFee(base)).toEqual({ kind: 'unset' })
  })

  it('skips an amount whose currency is missing instead of formatting it', () => {
    expect(resolveDomainFee({ ...base, purchase_amount: 1044, purchase_currency: null })).toEqual({
      kind: 'unset',
    })
    expect(
      resolveDomainFee({
        ...base,
        purchase_amount: 1044,
        purchase_currency: null,
        renewal_amount: 6800,
        renewal_currency: 'CNY',
      }),
    ).toEqual({ kind: 'paid', purchase: null, renewal: '¥68.00' })
  })

  it('formats a zero amount normally', () => {
    expect(resolveDomainFee({ ...base, purchase_amount: 0, purchase_currency: 'USD' })).toEqual({
      kind: 'paid',
      purchase: '$0.00',
      renewal: null,
    })
  })
})
