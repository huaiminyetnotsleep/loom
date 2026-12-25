import { describe, expect, it } from 'vitest'
import {
  daysUntilExpiry,
  expiryCycleProgress,
  formatDomainDate,
  formatExpiryCountdown,
} from '../domain-expiry'

describe('formatDomainDate', () => {
  it('formats ISO YYYY-MM-DD dates as YYYY/MM/DD', () => {
    expect(formatDomainDate('2026-12-10')).toBe('2026/12/10')
    expect(formatDomainDate('2020-02-01')).toBe('2020/02/01')
  })

  it('returns non-ISO strings untouched', () => {
    expect(formatDomainDate('2026/12/10')).toBe('2026/12/10')
  })
})

describe('daysUntilExpiry', () => {
  it('returns 0 on the expiry day', () => {
    expect(daysUntilExpiry('2026-12-10', '2026-12-10')).toBe(0)
  })

  it('returns negative days after expiry', () => {
    expect(daysUntilExpiry('2026-12-05', '2026-12-10')).toBe(-5)
  })

  it('returns positive days before expiry', () => {
    expect(daysUntilExpiry('2026-12-31', '2026-12-10')).toBe(21)
  })

  it('crosses month and year boundaries by UTC calendar days', () => {
    expect(daysUntilExpiry('2027-01-01', '2026-12-31')).toBe(1)
    expect(daysUntilExpiry('2026-02-01', '2026-01-31')).toBe(1)
  })

  it('counts the leap day in 2028', () => {
    expect(daysUntilExpiry('2028-03-01', '2028-02-28')).toBe(2)
  })
})

describe('formatExpiryCountdown', () => {
  it('describes expired domains', () => {
    expect(formatExpiryCountdown('2026-12-01', '2026-12-10')).toBe('已过期 9 天')
  })

  it('describes the expiry day without calling it expired', () => {
    expect(formatExpiryCountdown('2026-12-10', '2026-12-10')).toBe('今天到期')
  })

  it('describes remaining days', () => {
    expect(formatExpiryCountdown('2026-12-11', '2026-12-10')).toBe('还有 1 天到期')
    expect(formatExpiryCountdown('2027-01-09', '2026-12-10')).toBe('还有 30 天到期')
  })
})

describe('expiryCycleProgress', () => {
  it('computes clamped percentage progress and rejects invalid ranges', () => {
    expect(expiryCycleProgress(null, '2027-01-01', '2026-06-01')).toBeNull()
    expect(expiryCycleProgress('2027-01-01', '2026-01-01', '2026-06-01')).toBeNull()
    expect(expiryCycleProgress('2026-01-01', '2026-01-11', '2026-01-06')).toBe(50)
    expect(expiryCycleProgress('2026-01-01', '2026-01-11', '2025-12-01')).toBe(0)
    expect(expiryCycleProgress('2026-01-01', '2026-01-11', '2026-02-01')).toBe(100)
  })
})
