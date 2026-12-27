import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import {
  buildSettingsSaveInput,
  browserTimezoneNote,
  contractTzOffset,
  describeBrowserTimeZone,
  formatUtcOffset,
  initialSettingsFormValues,
  settingsClientContext,
  validateReminderTime,
} from '../notification-settings'

const settings: NotificationSettings = {
  enabled: true,
  reminderTime: '08:30',
  tzOffset: 480,
  categories: { auth: true, domains: false, sites: true, accounts: false },
  siteUrl: 'https://loom.example',
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const TZ_CASES = [
  { timeZone: 'Asia/Shanghai', jsOffset: -480, expected: 480 },
  { timeZone: 'America/New_York', jsOffset: 300, expected: -300 },
  { timeZone: 'UTC', jsOffset: 0, expected: 0 },
] as const

/** 临时钉死进程时区，结束后恢复原值，避免断言依赖运行机器的时区。 */
function withSystemTimeZone<T>(timeZone: string, run: () => T): T {
  const original = process.env.TZ
  process.env.TZ = timeZone
  try {
    return run()
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
}

describe('initialSettingsFormValues', () => {
  it('copies only the editable fields from the settings object', () => {
    const values = initialSettingsFormValues(settings)

    expect(values).toEqual({
      enabled: true,
      reminderTime: '08:30',
      categories: { auth: true, domains: false, sites: true, accounts: false },
    })
    expect(values.categories).not.toBe(settings.categories)
  })

  it('falls back to the contract defaults when no settings are given', () => {
    expect(initialSettingsFormValues()).toEqual({
      enabled: DEFAULT_NOTIFICATION_SETTINGS.enabled,
      reminderTime: DEFAULT_NOTIFICATION_SETTINGS.reminderTime,
      categories: DEFAULT_NOTIFICATION_SETTINGS.categories,
    })
  })
})

describe('validateReminderTime', () => {
  it.each(['00:00', '09:05', '12:30', '23:59', ' 09:00 '])('accepts %s', (value) => {
    expect(validateReminderTime(value)).toBeNull()
  })

  it.each(['', '9:00', '24:00', '09:60', '09:00:00', '09', 'ab:cd'])('rejects %s', (value) => {
    expect(validateReminderTime(value)).toBe('提醒时间必须是 HH:mm 格式（例如 09:00）')
  })
})

describe('contractTzOffset', () => {
  it('flips the sign of JS getTimezoneOffset so east is positive', () => {
    // UTC+8 的浏览器 getTimezoneOffset 为 -480，契约口径应为 480。
    expect(contractTzOffset(-480)).toBe(480)
    // UTC-5 的浏览器 getTimezoneOffset 为 300，契约口径应为 -300。
    expect(contractTzOffset(300)).toBe(-300)
    expect(contractTzOffset(0)).toBe(0)
  })
})

describe('settingsClientContext', () => {
  it.each(TZ_CASES)(
    'converts $timeZone to the east-positive tzOffset $expected with the provided origin',
    ({ timeZone, jsOffset, expected }) => {
      const context = withSystemTimeZone(timeZone, () => {
        const now = new Date('2026-12-27T12:00:00.000Z')
        // 先确认进程已按钉死的时区计算 JS 偏移，避免断言跟随运行环境。
        expect(now.getTimezoneOffset()).toBe(jsOffset)
        return settingsClientContext(now, 'https://loom.example')
      })

      expect(context.tzOffset).toBe(expected)
      expect(context.siteUrl).toBe('https://loom.example')
    },
  )

  it('returns positive zero rather than -0 in UTC', () => {
    const context = withSystemTimeZone('UTC', () => {
      const now = new Date('2026-12-27T12:00:00.000Z')
      expect(now.getTimezoneOffset()).toBe(0)
      return settingsClientContext(now, 'https://loom.example')
    })

    expect(Object.is(context.tzOffset, 0)).toBe(true)
  })

  it('reads window.location.origin when no origin is passed', () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } })

    const context = withSystemTimeZone('Asia/Shanghai', () => {
      const now = new Date('2026-12-27T12:00:00.000Z')
      expect(now.getTimezoneOffset()).toBe(-480)
      return settingsClientContext(now)
    })

    expect(context).toEqual({
      tzOffset: 480,
      siteUrl: 'https://app.example',
    })
  })

  it('keeps an explicit null origin as null even when window exists', () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } })

    expect(settingsClientContext(new Date(), null).siteUrl).toBeNull()
  })

  it('returns a null siteUrl when there is no window', () => {
    expect(settingsClientContext(new Date()).siteUrl).toBeNull()
  })
})

describe('buildSettingsSaveInput', () => {
  it('assembles the PUT body with the given tzOffset and siteUrl', () => {
    const input = buildSettingsSaveInput(
      {
        enabled: true,
        reminderTime: ' 09:15 ',
        categories: { auth: false, domains: true, sites: true, accounts: false },
      },
      { tzOffset: 480, siteUrl: 'https://loom.example' },
    )

    expect(input).toEqual({
      enabled: true,
      reminderTime: '09:15',
      tzOffset: 480,
      categories: { auth: false, domains: true, sites: true, accounts: false },
      siteUrl: 'https://loom.example',
    })
  })

  it('preserves negative tzOffset (west of UTC) and a null siteUrl', () => {
    const input = buildSettingsSaveInput(
      { ...initialSettingsFormValues(settings), enabled: false },
      { tzOffset: -300, siteUrl: null },
    )

    expect(input.tzOffset).toBe(-300)
    expect(input.siteUrl).toBeNull()
    expect(input.enabled).toBe(false)
  })

  it('does not share the categories object with the form values', () => {
    const values = initialSettingsFormValues(settings)
    const input = buildSettingsSaveInput(values, { tzOffset: 0, siteUrl: null })

    expect(input.categories).not.toBe(values.categories)
    expect(input.categories).toEqual(values.categories)
  })
})

describe('timezone note formatting', () => {
  it('formats positive, negative and half-hour offsets', () => {
    expect(formatUtcOffset(480)).toBe('UTC+8')
    expect(formatUtcOffset(-300)).toBe('UTC-5')
    expect(formatUtcOffset(330)).toBe('UTC+5:30')
    expect(formatUtcOffset(-210)).toBe('UTC-3:30')
    expect(formatUtcOffset(0)).toBe('UTC+0')
  })

  it('formats the browser timezone note in the expected shape', () => {
    expect(describeBrowserTimeZone('Asia/Shanghai', 480)).toBe(
      '按你当前的时区 Asia/Shanghai (UTC+8)',
    )
  })

  it('reads the resolved timezone and current offset from the runtime', () => {
    const now = new Date()
    const note = browserTimezoneNote(now)
    const expectedOffset = formatUtcOffset(-now.getTimezoneOffset())

    expect(note).toContain('按你当前的时区 ')
    expect(note).toContain(`(${expectedOffset})`)
  })
})
