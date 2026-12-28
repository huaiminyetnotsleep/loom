import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseTimeZoneSetting } from '@loom/contracts/time-zone'
import {
  detectSetupTimeZone,
  readBrowserTimeZone,
  resolveSetupTimeZone,
} from '../browser-time-zone'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('resolveSetupTimeZone', () => {
  it('uses the normalized IANA name for a recognizable browser zone', () => {
    const expected = parseTimeZoneSetting('Asia/Shanghai')?.name
    expect(expected).toBeDefined()
    expect(resolveSetupTimeZone('Asia/Shanghai')).toBe(expected)
  })

  it('accepts IANA aliases and normalizes them through the contract', () => {
    const expected = parseTimeZoneSetting('Asia/Calcutta')?.name
    expect(expected).toBeDefined()
    expect(resolveSetupTimeZone('Asia/Calcutta')).toBe(expected)
  })

  it('falls back to UTC for missing, malformed, fixed-offset and legacy names', () => {
    expect(resolveSetupTimeZone(undefined)).toBe('UTC')
    expect(resolveSetupTimeZone(null)).toBe('UTC')
    expect(resolveSetupTimeZone('')).toBe('UTC')
    expect(resolveSetupTimeZone('+08:00')).toBe('UTC')
    expect(resolveSetupTimeZone('UTC+8')).toBe('UTC')
    expect(resolveSetupTimeZone('Etc/GMT+8')).toBe('UTC')
    expect(resolveSetupTimeZone('EST')).toBe('UTC')
    expect(resolveSetupTimeZone('SystemV/EST5')).toBe('UTC')
    expect(resolveSetupTimeZone(480)).toBe('UTC')
  })

  it('maps UTC aliases to UTC', () => {
    expect(resolveSetupTimeZone('GMT')).toBe('UTC')
    expect(resolveSetupTimeZone('Etc/UTC')).toBe('UTC')
  })
})

describe('browser time zone detection', () => {
  it('reads the browser-reported time zone string', () => {
    vi.stubGlobal('Intl', {
      DateTimeFormat: class {
        resolvedOptions() {
          return { timeZone: 'Asia/Tokyo' }
        }
      },
    })

    expect(readBrowserTimeZone()).toBe('Asia/Tokyo')
    expect(detectSetupTimeZone()).toBe(parseTimeZoneSetting('Asia/Tokyo')?.name)
  })

  it('falls back to UTC when the browser reports an unrecognizable zone', () => {
    vi.stubGlobal('Intl', {
      DateTimeFormat: class {
        resolvedOptions() {
          return { timeZone: '+08:00' }
        }
      },
    })

    expect(detectSetupTimeZone()).toBe('UTC')
  })

  it('falls back to UTC when Intl throws or returns a non-string zone', () => {
    vi.stubGlobal('Intl', {
      DateTimeFormat: class {
        resolvedOptions(): { timeZone?: unknown } {
          return { timeZone: 8 }
        }
      },
    })
    expect(readBrowserTimeZone()).toBeUndefined()
    expect(detectSetupTimeZone()).toBe('UTC')

    vi.stubGlobal('Intl', {
      DateTimeFormat: class {
        constructor() {
          throw new Error('Intl unavailable')
        }
      },
    })
    expect(readBrowserTimeZone()).toBeUndefined()
    expect(detectSetupTimeZone()).toBe('UTC')
  })
})
