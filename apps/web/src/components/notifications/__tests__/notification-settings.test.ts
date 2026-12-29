import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import {
  buildSettingsSaveInput,
  initialSettingsFormValues,
  isLegacyReminderTime,
  LEGACY_REMINDER_TIME_SUFFIX,
  NOTIFICATION_REMINDER_HOUR_OPTIONS,
  reminderTimeLabel,
  reminderTimeOptions,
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
  { timeZone: 'Asia/Shanghai', jsOffset: -480 },
  { timeZone: 'America/New_York', jsOffset: 300 },
  { timeZone: 'UTC', jsOffset: 0 },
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

describe('reminder time hour options and legacy values', () => {
  it('offers every whole hour from 00:00 to 23:00', () => {
    expect(NOTIFICATION_REMINDER_HOUR_OPTIONS).toHaveLength(24)
    expect(NOTIFICATION_REMINDER_HOUR_OPTIONS[0]).toBe('00:00')
    expect(NOTIFICATION_REMINDER_HOUR_OPTIONS[23]).toBe('23:00')
    for (const value of NOTIFICATION_REMINDER_HOUR_OPTIONS) {
      expect(validateReminderTime(value), value).toBeNull()
      expect(isLegacyReminderTime(value), value).toBe(false)
    }
  })

  it('detects only valid non-whole-hour minute values as legacy', () => {
    expect(isLegacyReminderTime('09:15')).toBe(true)
    expect(isLegacyReminderTime('23:59')).toBe(true)
    expect(isLegacyReminderTime('09:00')).toBe(false)
    expect(isLegacyReminderTime('08:30')).toBe(true)
    expect(isLegacyReminderTime('9:00')).toBe(false)
    expect(isLegacyReminderTime('24:00')).toBe(false)
    expect(reminderTimeLabel('09:15')).toBe(`09:15${LEGACY_REMINDER_TIME_SUFFIX}`)
    expect(reminderTimeLabel('09:00')).toBe('09:00')
  })

  it('builds 24 hour options and keeps a saved legacy minute value unrounded as an extra option', () => {
    const hoursOnly = reminderTimeOptions('09:00')
    expect(hoursOnly).toHaveLength(24)
    expect(hoursOnly.map((option) => option.value)).toEqual(NOTIFICATION_REMINDER_HOUR_OPTIONS)

    expect(reminderTimeOptions()).toHaveLength(24)
    expect(reminderTimeOptions('not-a-time')).toHaveLength(24)

    const withLegacy = reminderTimeOptions('09:15')
    expect(withLegacy).toHaveLength(25)
    expect(withLegacy[0]).toEqual({ value: '09:15', label: `09:15${LEGACY_REMINDER_TIME_SUFFIX}` })
    expect(withLegacy.slice(1).map((option) => option.value)).toEqual(
      NOTIFICATION_REMINDER_HOUR_OPTIONS,
    )
    expect(withLegacy[10]?.value).toBe('09:00')
  })

  it('preserves a legacy reminder time through form values and save input', () => {
    const legacySettings = { ...settings, reminderTime: '09:15' }
    const values = initialSettingsFormValues(legacySettings)
    expect(values.reminderTime).toBe('09:15')
    const input = buildSettingsSaveInput(values, { siteUrl: null })
    expect(input.reminderTime).toBe('09:15')
    expect(input).not.toHaveProperty('tzOffset')
  })
})

describe('settingsClientContext', () => {
  it('reads window.location.origin when no origin is passed', () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } })

    expect(settingsClientContext()).toEqual({ siteUrl: 'https://app.example' })
  })

  it('uses an explicit origin over window.location.origin', () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } })

    expect(settingsClientContext('https://loom.example')).toEqual({
      siteUrl: 'https://loom.example',
    })
  })

  it('keeps an explicit null origin as null even when window exists', () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } })

    expect(settingsClientContext(null).siteUrl).toBeNull()
  })

  it('returns a null siteUrl when there is no window', () => {
    expect(settingsClientContext().siteUrl).toBeNull()
  })
})

describe('buildSettingsSaveInput', () => {
  it('assembles the PUT body with siteUrl and without a browser tzOffset', () => {
    const input = buildSettingsSaveInput(
      {
        enabled: true,
        reminderTime: ' 09:15 ',
        categories: { auth: false, domains: true, sites: true, accounts: false },
      },
      { siteUrl: 'https://loom.example' },
    )

    expect(input).toEqual({
      enabled: true,
      reminderTime: '09:15',
      categories: { auth: false, domains: true, sites: true, accounts: false },
      siteUrl: 'https://loom.example',
    })
    expect(input).not.toHaveProperty('tzOffset')
  })

  it.each(TZ_CASES)(
    'omits tzOffset in $timeZone while preserving siteUrl',
    ({ timeZone, jsOffset }) => {
      const body = withSystemTimeZone(timeZone, () => {
        const now = new Date('2026-12-27T12:00:00.000Z')
        // 先确认进程已按钉死的时区计算 JS 偏移，再验证保存请求体不读取它。
        expect(now.getTimezoneOffset()).toBe(jsOffset)
        return buildSettingsSaveInput(
          { ...initialSettingsFormValues(settings), reminderTime: '09:00' },
          settingsClientContext('https://loom.example'),
        )
      })

      expect(body).toEqual({
        enabled: true,
        reminderTime: '09:00',
        categories: settings.categories,
        siteUrl: 'https://loom.example',
      })
      expect(body).not.toHaveProperty('tzOffset')
    },
  )

  it('keeps positive-zero UTC browsers from leaking a signed zero tzOffset into JSON', () => {
    const body = withSystemTimeZone('UTC', () => {
      const now = new Date('2026-12-27T12:00:00.000Z')
      expect(now.getTimezoneOffset()).toBe(0)
      return buildSettingsSaveInput(
        initialSettingsFormValues(settings),
        settingsClientContext('https://loom.example'),
      )
    })

    expect(Object.keys(body)).not.toContain('tzOffset')
    expect(JSON.parse(JSON.stringify(body))).toEqual({
      enabled: true,
      reminderTime: '08:30',
      categories: settings.categories,
      siteUrl: 'https://loom.example',
    })
  })

  it('preserves a disabled state and a null siteUrl', () => {
    const input = buildSettingsSaveInput(
      { ...initialSettingsFormValues(settings), enabled: false },
      { siteUrl: null },
    )

    expect(input.siteUrl).toBeNull()
    expect(input.enabled).toBe(false)
    expect(input).not.toHaveProperty('tzOffset')
  })

  it('does not share the categories object with the form values', () => {
    const values = initialSettingsFormValues(settings)
    const input = buildSettingsSaveInput(values, { siteUrl: null })

    expect(input.categories).not.toBe(values.categories)
    expect(input.categories).toEqual(values.categories)
  })
})
