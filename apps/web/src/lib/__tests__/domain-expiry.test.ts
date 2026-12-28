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

  it('counts the leap day in 2028 and crosses year boundaries by calendar days', () => {
    expect(daysUntilExpiry('2028-02-29', '2028-02-28')).toBe(1)
    expect(daysUntilExpiry('2028-03-01', '2028-02-28')).toBe(2)
    expect(daysUntilExpiry('2028-03-01', '2027-12-31')).toBe(61)
    expect(daysUntilExpiry('2029-01-01', '2028-12-31')).toBe(1)
  })

  it('keeps stored extreme dates finite, including year 0000, instead of NaN', () => {
    expect(daysUntilExpiry('0000-01-01', '0000-01-01')).toBe(0)
    expect(daysUntilExpiry('0000-03-01', '0000-02-28')).toBe(2)
    expect(daysUntilExpiry('2026-12-28', '0000-01-01')).toBe(740343)
    expect(daysUntilExpiry('9999-12-31', '2026-12-28')).toBe(2912081)
    expect(formatExpiryCountdown('0000-01-01', '2026-12-28')).toBe('已过期 740343 天')
    expect(formatExpiryCountdown('9999-12-31', '2026-12-28')).not.toContain('NaN')
  })

  it('uses pure calendar day differences without depending on real-hour or runtime timezone', () => {
    // 纽约春季 23 小时日、秋季 25 小时日都只算一个日历日；本测试在不同 TZ 下结果一致。
    expect(daysUntilExpiry('2027-03-15', '2027-03-14')).toBe(1)
    expect(daysUntilExpiry('2027-11-08', '2027-11-07')).toBe(1)
    expect(daysUntilExpiry('2026-12-31', '2026-12-31')).toBe(0)
    expect(daysUntilExpiry('2026-02-30', '2026-01-01')).toBeNaN()
    expect(daysUntilExpiry('2027-01-01', 'not-a-date')).toBeNaN()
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

  it('takes the system local date as an explicit parameter across year boundaries', () => {
    expect(formatExpiryCountdown('2027-01-01', '2026-12-31')).toBe('还有 1 天到期')
    expect(formatExpiryCountdown('2026-12-31', '2027-01-01')).toBe('已过期 1 天')
    expect(formatExpiryCountdown('2028-02-29', '2028-02-28')).toBe('还有 1 天到期')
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

  it('computes progress across year 0000 without NaN', () => {
    expect(expiryCycleProgress('0000-01-01', '0000-01-11', '0000-01-06')).toBe(50)
    expect(expiryCycleProgress('0000-01-01', '9999-12-31', '2026-12-28')).not.toBeNaN()
  })

  it('computes progress with pure calendar days across leap days and invalid dates', () => {
    expect(expiryCycleProgress('2028-02-28', '2028-03-01', '2028-02-29')).toBe(50)
    expect(expiryCycleProgress('2027-12-31', '2028-01-02', '2028-01-01')).toBe(50)
    expect(expiryCycleProgress('2026-02-30', '2026-03-02', '2026-03-01')).toBeNull()
    expect(expiryCycleProgress('2026-01-01', 'not-a-date', '2026-01-02')).toBeNull()
  })
})
