import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  EXPIRY_REMINDER_DAILY_WINDOW_DAYS,
  EXPIRY_REMINDER_MILESTONE_DAYS,
  INVALID_STANDARD_WEBHOOK_SECRET_MESSAGE,
  NOTIFICATION_MAX_ATTEMPTS,
  NOTIFICATION_RETRY_DELAYS_MS,
  NOTIFICATION_STUCK_MS,
  NOTIFICATION_TTL_MS,
  isBlockedWebhookHost,
  notificationChannelCreateSchema,
  notificationChannelHint,
  notificationChannelPatchSchema,
  notificationChannelTestRequestSchema,
  notificationContentSchema,
  notificationSettingsSchema,
  parseNotificationChannelConfig,
  parseNotificationSettings,
  shouldRemindExpiry,
} from '@loom/contracts/notifications'

const validConfigs = {
  webhook: { url: 'https://hooks.example.com/notify?token=abcdef1234', secret: 'signing-secret' },
  telegram: { botToken: '123456789:ABCdefGHI_jkl-MNO', chatId: '-1001234567890' },
  discord: { webhookUrl: 'https://discord.com/api/webhooks/123456/abcdefghijklmnop' },
  feishu: {
    webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456-7890',
    secret: 's',
  },
  dingtalk: {
    webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890',
    secret: 'SECabcdef',
  },
} as const

const create = (type: keyof typeof validConfigs, config: unknown) =>
  notificationChannelCreateSchema.safeParse({ type, name: '通知渠道', config })

describe('notification channel config contract', () => {
  it('accepts valid configs for all five channel types', () => {
    for (const [type, config] of Object.entries(validConfigs)) {
      const result = create(type as keyof typeof validConfigs, config)
      expect(result.success, type).toBe(true)
      if (result.success) expect(result.data.enabled).toBe(true)
    }
  })

  it('accepts the larksuite feishu prefix and optional secrets', () => {
    expect(
      create('feishu', {
        webhookUrl: 'https://open.larksuite.com/open-apis/bot/v2/hook/abcdef123456-7890',
      }).success,
    ).toBe(true)
    expect(create('webhook', { url: 'http://192.168.1.20:8080/hook' }).success).toBe(true)
    expect(create('webhook', { url: 'https://hooks.example.com/notify', secret: '' }).success).toBe(
      true,
    )
    expect(
      create('discord', {
        webhookUrl: 'https://discord.com/api/webhooks/123456/abcDEF_-123',
      }).success,
    ).toBe(true)
  })

  it('validates whsec_ webhook secrets as strict non-empty base64 while allowing plain strings', () => {
    for (const secret of ['whsec_YWJjZA==', 'whsec_AAAA', 'plain secret ! not base64']) {
      expect(create('webhook', { url: validConfigs.webhook.url, secret }).success, secret).toBe(
        true,
      )
    }
    for (const secret of ['whsec_', 'whsec_abc', 'whsec_====', 'whsec_not!base64']) {
      const result = create('webhook', { url: validConfigs.webhook.url, secret })
      expect(result.success, secret).toBe(false)
      if (!result.success) {
        expect(result.error.issues, secret).toContainEqual(
          expect.objectContaining({
            path: ['config', 'secret'],
            message: INVALID_STANDARD_WEBHOOK_SECRET_MESSAGE,
          }),
        )
      }

      const configResult = parseNotificationChannelConfig('webhook', {
        url: validConfigs.webhook.url,
        secret,
      })
      expect(configResult.success, secret).toBe(false)
      if (!configResult.success) {
        expect(configResult.error.issues, secret).toContainEqual(
          expect.objectContaining({
            path: ['config', 'secret'],
            message: INVALID_STANDARD_WEBHOOK_SECRET_MESSAGE,
          }),
        )
      }
    }
  })

  it('rejects wrong host prefixes and empty suffixes', () => {
    const invalidUrls = [
      ['discord', 'https://discord.com.evil.com/api/webhooks/123/abc'],
      ['discord', 'https://discord.com/api/webhooks/'],
      ['discord', 'http://discord.com/api/webhooks/123/abc'],
      ['feishu', 'https://open.feishu.cn.evil.com/open-apis/bot/v2/hook/abcdef1234567890'],
      ['feishu', 'https://open.larksuite.com/open-apis/bot/v2/hook/'],
      ['dingtalk', 'https://oapi.dingtalk.com.evil.com/robot/send?access_token=abcdef1234567890'],
      ['dingtalk', 'https://oapi.dingtalk.com/robot/send'],
    ] as const
    for (const [type, webhookUrl] of invalidUrls) {
      expect(create(type, { webhookUrl }).success, `${type} ${webhookUrl}`).toBe(false)
    }
  })

  it('rejects manipulated discord, feishu and dingtalk webhook urls', () => {
    const invalidUrls = [
      // Discord：固定主机、固定 /api/webhooks/<id>/<token> 两段、无查询串与哈希
      ['discord', 'https://discord.com/api/webhooks/@evil.com'],
      ['discord', 'https://discord.com/api/webhooks/../evil'],
      ['discord', 'https://discord.com/api/webhooks/\\@evil.com'],
      ['discord', 'https://discord.com/api/webhooks/..%2f..%2fevil'],
      ['discord', 'https://discord.com@evil.com/api/webhooks/1/abc'],
      ['discord', 'https://discord.com/api/webhooks/1/'],
      ['discord', 'https://discord.com/api/webhooks//abc'],
      ['discord', 'https://discord.com/api/webhooks/1/abc?x=1'],
      ['discord', 'https://discord.com/api/webhooks/1/abc#frag'],
      ['discord', 'https://discord.com:8443/api/webhooks/1/abc'],
      ['discord', 'https://discord.com/api/webhooks/1/abc/'],
      // 飞书：固定主机、固定 /open-apis/bot/v2/hook/<token>、token 16–64 位
      ['feishu', 'https://open.feishu.cn/open-apis/bot/v2/hook/../evil'],
      ['feishu', 'https://open.feishu.cn/open-apis/bot/v2/hook/@evil'],
      ['feishu', 'https://open.feishu.cn/open-apis/bot/v2/hook/short'],
      ['feishu', `https://open.feishu.cn/open-apis/bot/v2/hook/${'a'.repeat(65)}`],
      ['feishu', 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef1234567890?x=1'],
      ['feishu', 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef1234567890#frag'],
      ['feishu', 'https://open.feishu.cn.evil.com/open-apis/bot/v2/hook/abcdef1234567890'],
      ['feishu', 'https://open.larksuite.com/open-apis/bot/v2/hook/../evil'],
      ['feishu', 'https://open.larksuite.com/open-apis/bot/v2/hook/@evil'],
      // 钉钉：固定主机、path 恰好 /robot/send、查询串恰好 access_token=<16–128 位>
      ['dingtalk', 'https://oapi.dingtalk.com/robot/send/../evil?access_token=abcdef1234567890'],
      ['dingtalk', 'https://oapi.dingtalk.com/robot/send/@evil?access_token=abcdef1234567890'],
      ['dingtalk', 'https://oapi.dingtalk.com/robot/sendevil?access_token=abcdef1234567890'],
      ['dingtalk', 'https://oapi.dingtalk.com/robot/send?access_token=abc'],
      ['dingtalk', 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890&x=1'],
      ['dingtalk', 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890#frag'],
      ['dingtalk', `https://oapi.dingtalk.com/robot/send?access_token=${'a'.repeat(129)}`],
      ['dingtalk', 'https://oapi.dingtalk.com/robot/send?token=abcdef1234567890'],
      ['dingtalk', 'https://oapi.dingtalk.com:8443/robot/send?access_token=abcdef1234567890'],
    ] as const
    for (const [type, webhookUrl] of invalidUrls) {
      expect(create(type, { webhookUrl }).success, `${type} ${webhookUrl}`).toBe(false)
    }
    const validUrls = [
      ['discord', 'https://discord.com/api/webhooks/123456/abcdefghijklmnop'],
      ['feishu', 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef1234567890'],
      ['feishu', 'https://open.larksuite.com/open-apis/bot/v2/hook/abcdef123456-7890'],
      ['dingtalk', 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890'],
    ] as const
    for (const [type, webhookUrl] of validUrls) {
      expect(create(type, { webhookUrl }).success, `${type} ${webhookUrl}`).toBe(true)
    }
  })

  it('rejects credentials and non-http protocols in webhook urls', () => {
    for (const url of [
      'https://user:pass@hooks.example.com/notify',
      'https://user@hooks.example.com/notify',
      'ftp://hooks.example.com/notify',
      'file:///etc/passwd',
      'ws://hooks.example.com/notify',
      'http:example.com/notify',
      '/relative/path',
      'not a url',
    ]) {
      expect(create('webhook', { url }).success, url).toBe(false)
    }
  })

  it('rejects blocked webhook hosts and allows private network and NAT64 hosts', () => {
    for (const url of [
      'http://localhost:8080/hook',
      'http://localhost./x',
      'http://localhost../x',
      'http://localhost.../x',
      'http://LOCALHOST/x',
      'http://api.localhost/hook',
      'http://127.0.0.1/hook',
      'http://127.0.0.1../x',
      'http://127.1.2.3/hook',
      'http://127.1/',
      'http://127.1../x',
      'http://0../x',
      'http://0/',
      'http://0x7f.0.0.1/',
      'http://0x7f.0.0.1../x',
      'http://0x7f000001/',
      'http://017700000001/',
      'http://0177.0.0.1../x',
      'http://2130706433/hook',
      'http://2130706433../x',
      'http://[::1]/hook',
      'http://169.254.169.254/latest/meta-data',
      'http://[fe80::1]/hook',
      'http://[fe80::1%25eth0]/x',
      'http://0.0.0.0/hook',
      'http://[::ffff:127.0.0.1]/hook',
      'http://[::ffff:7f00:1]/',
      'http://[::ffff:0:127.0.0.1]/',
      'http://[::]/hook',
    ]) {
      expect(create('webhook', { url }).success, url).toBe(false)
    }
    for (const url of [
      'http://10.0.0.5/hook',
      'http://10.0.0.5/x',
      'http://172.16.0.1/hook',
      'http://172.16.0.9/x',
      'http://172.31.255.254/hook',
      'http://192.168.0.10/hook',
      'http://192.168.1.10:5678/webhook',
      'http://172.32.0.1/hook',
      'http://n8n:5678/webhook',
      'http://example.com/x',
      'https://hooks.example.com/services/T1/B2/x',
      'http://metadata.internal/hook',
      // 黑名单只挡字面上的回环和链路本地地址；NAT64（64:ff9b::/96）等非字面地址放行。
      'http://[64:ff9b::7f00:1]/x',
    ]) {
      expect(create('webhook', { url }).success, url).toBe(true)
    }
    expect(isBlockedWebhookHost('[::1]')).toBe(true)
    expect(isBlockedWebhookHost('LOCALHOST.')).toBe(true)
    expect(isBlockedWebhookHost('localhost..')).toBe(true)
    expect(isBlockedWebhookHost('[::ffff:7f00:1]')).toBe(true)
    expect(isBlockedWebhookHost('[::ffff:0:7f00:1]')).toBe(true)
    expect(isBlockedWebhookHost('[fe80::1%25eth0]')).toBe(true)
    expect(isBlockedWebhookHost('10.1.2.3')).toBe(false)
    expect(isBlockedWebhookHost('example.com')).toBe(false)
  })

  it('enforces the webhook url length boundary', () => {
    const base = 'https://example.com/'
    const urlAtLimit = `${base}${'a'.repeat(2048 - base.length)}`
    expect(urlAtLimit).toHaveLength(2048)
    expect(create('webhook', { url: urlAtLimit }).success).toBe(true)
    expect(create('webhook', { url: `${urlAtLimit}a` }).success).toBe(false)
  })

  it('validates telegram token and chat id loosely but rejects malformed values', () => {
    expect(create('telegram', { botToken: '123:abc', chatId: '12345' }).success).toBe(true)
    expect(create('telegram', { botToken: '123:abc', chatId: '-100123' }).success).toBe(true)
    expect(
      create('telegram', { botToken: '123:abc', chatId: '-10012345678901234567' }).success,
    ).toBe(true)
    expect(create('telegram', { botToken: '123:abc', chatId: `-${'1'.repeat(63)}` }).success).toBe(
      true,
    )
    expect(create('telegram', { botToken: '1:' + 'a'.repeat(510), chatId: '12345' }).success).toBe(
      true,
    )
    for (const config of [
      { botToken: 'not-a-token', chatId: '123' },
      { botToken: '123:', chatId: '123' },
      { botToken: '123:abc', chatId: 'abc' },
      { botToken: '123:abc', chatId: '+100' },
      { botToken: '123:abc', chatId: '--100' },
      { botToken: '123:abc', chatId: '@channel' },
      { botToken: '123:abc', chatId: '1.5' },
      { botToken: '123:abc', chatId: '' },
      { botToken: '123:abc', chatId: 123 },
      { botToken: '123:abc', chatId: `-${'1'.repeat(64)}` },
      { botToken: '1:' + 'a'.repeat(511), chatId: '12345' },
      { botToken: '123:abc', chatId: '123', extra: true },
    ]) {
      expect(create('telegram', config).success, JSON.stringify(config)).toBe(false)
    }
  })

  it('checks config against the given channel type for updates', () => {
    expect(parseNotificationChannelConfig('discord', validConfigs.discord).success).toBe(true)
    expect(parseNotificationChannelConfig('discord', validConfigs.feishu).success).toBe(false)
    expect(
      notificationChannelTestRequestSchema.safeParse({
        type: 'webhook',
        config: validConfigs.webhook,
      }).success,
    ).toBe(true)
    expect(
      notificationChannelTestRequestSchema.safeParse({
        type: 'webhook',
        config: validConfigs.discord,
      }).success,
    ).toBe(false)
  })

  it('validates channel name and enforces valid patch fields', () => {
    expect(
      notificationChannelCreateSchema.safeParse({
        type: 'discord',
        name: '  ',
        config: validConfigs.discord,
      }).success,
    ).toBe(false)
    expect(
      notificationChannelCreateSchema.safeParse({
        type: 'discord',
        name: 'a'.repeat(51),
        config: validConfigs.discord,
      }).success,
    ).toBe(false)
    expect(
      notificationChannelCreateSchema.safeParse({
        type: 'discord',
        name: ' 工作群 ',
        config: validConfigs.discord,
        enabled: false,
      }),
    ).toMatchObject({ success: true, data: { name: '工作群', enabled: false } })
    expect(notificationChannelPatchSchema.safeParse({}).success).toBe(false)
    expect(notificationChannelPatchSchema.safeParse({ name: '新名字' }).success).toBe(true)
    expect(notificationChannelPatchSchema.safeParse({ config: validConfigs.discord }).success).toBe(
      true,
    )
    expect(notificationChannelPatchSchema.safeParse({ config: {} }).success).toBe(true)
    expect(notificationChannelPatchSchema.safeParse({ enabled: false }).success).toBe(true)
    for (const config of [null, [], 'discord', 1, true]) {
      expect(
        notificationChannelPatchSchema.safeParse({ config }).success,
        JSON.stringify(config),
      ).toBe(false)
    }
  })

  it('masks only the last four characters of one credential, hiding short credentials', () => {
    const webhook = create('webhook', validConfigs.webhook)
    expect(webhook.success).toBe(true)
    if (webhook.success) {
      const hint = notificationChannelHint(webhook.data)
      expect(hint).toBe('****1234')
      expect(hint).not.toContain('hooks.example.com')
    }
    const telegram = create('telegram', validConfigs.telegram)
    if (telegram.success) expect(notificationChannelHint(telegram.data)).toBe('****-MNO')
    const discord = create('discord', validConfigs.discord)
    if (discord.success) expect(notificationChannelHint(discord.data)).toBe('****mnop')
    const feishu = create('feishu', validConfigs.feishu)
    if (feishu.success) expect(notificationChannelHint(feishu.data)).toBe('****7890')
    const dingtalk = create('dingtalk', validConfigs.dingtalk)
    if (dingtalk.success) expect(notificationChannelHint(dingtalk.data)).toBe('****7890')
    // 不超过 8 位（含短地址 `http://a`）全部隐藏；9 位起才显示末 4 位。
    expect(
      notificationChannelHint({ type: 'telegram', config: { botToken: '1:a', chatId: '1' } }),
    ).toBe('****')
    expect(
      notificationChannelHint({
        type: 'telegram',
        config: { botToken: '1:abcde', chatId: '1' },
      }),
    ).toBe('****')
    expect(
      notificationChannelHint({
        type: 'telegram',
        config: { botToken: '1:abcdef', chatId: '1' },
      }),
    ).toBe('****')
    expect(
      notificationChannelHint({
        type: 'telegram',
        config: { botToken: '1:abcdefg', chatId: '1' },
      }),
    ).toBe('****defg')
    expect(notificationChannelHint({ type: 'webhook', config: { url: 'http://a' } })).toBe('****')
  })
})

describe('notification settings contract', () => {
  it('returns defaults for empty input', () => {
    expect(notificationSettingsSchema.parse({})).toEqual(DEFAULT_NOTIFICATION_SETTINGS)
    expect(parseNotificationSettings(null)).toEqual(DEFAULT_NOTIFICATION_SETTINGS)
    expect(parseNotificationSettings(undefined)).toEqual(DEFAULT_NOTIFICATION_SETTINGS)
    expect(parseNotificationSettings('null')).toEqual(DEFAULT_NOTIFICATION_SETTINGS)
    expect(DEFAULT_NOTIFICATION_SETTINGS).toEqual({
      enabled: false,
      reminderTime: '09:00',
      tzOffset: 0,
      categories: { auth: true, domains: true, sites: true, accounts: true },
      siteUrl: null,
    })
  })

  it('rejects malformed JSON and non-object stored settings', () => {
    for (const input of ['{', '', '[]', '"str"', '123', 'true']) {
      expect(() => parseNotificationSettings(input), input).toThrow()
    }
    for (const input of [[], 'str', 123, true]) {
      expect(() => parseNotificationSettings(input), String(input)).toThrow()
    }
  })

  it('validates reminder time format and tz offset range', () => {
    for (const reminderTime of ['00:00', '09:00', '23:59', '09:15', '07:15']) {
      expect(notificationSettingsSchema.safeParse({ reminderTime }).success, reminderTime).toBe(
        true,
      )
    }
    for (const reminderTime of ['24:00', '9:00', '09:60', '09:00:00', 'abc', '']) {
      expect(notificationSettingsSchema.safeParse({ reminderTime }).success, reminderTime).toBe(
        false,
      )
    }
    expect(notificationSettingsSchema.parse({ reminderTime: ' 09:30 ' }).reminderTime).toBe('09:30')
    expect(notificationSettingsSchema.safeParse({ reminderTime: ' 9:30 ' }).success).toBe(false)
    for (const tzOffset of [-840, 0, 480, 840]) {
      expect(notificationSettingsSchema.safeParse({ tzOffset }).success, String(tzOffset)).toBe(
        true,
      )
    }
    for (const tzOffset of [-841, 841, 8.5, '480']) {
      expect(notificationSettingsSchema.safeParse({ tzOffset }).success, String(tzOffset)).toBe(
        false,
      )
    }
  })

  it('normalizes siteUrl and validates it as an http url without credentials', () => {
    expect(notificationSettingsSchema.parse({ siteUrl: '  ' }).siteUrl).toBeNull()
    expect(notificationSettingsSchema.parse({ siteUrl: null }).siteUrl).toBeNull()
    expect(notificationSettingsSchema.parse({ siteUrl: ' http://loom.local:3000 ' }).siteUrl).toBe(
      'http://loom.local:3000',
    )
    for (const siteUrl of [
      'https://user:pass@loom.example.com',
      'ftp://loom.example.com',
      'loom.example.com',
      'http:loom.example.com',
    ]) {
      expect(notificationSettingsSchema.safeParse({ siteUrl }).success, siteUrl).toBe(false)
    }
    const base = 'https://example.com/'
    const siteUrlAtLimit = `${base}${'a'.repeat(2048 - base.length)}`
    expect(notificationSettingsSchema.safeParse({ siteUrl: siteUrlAtLimit }).success).toBe(true)
    expect(notificationSettingsSchema.safeParse({ siteUrl: `${siteUrlAtLimit}a` }).success).toBe(
      false,
    )
  })

  it('fills partial categories, strips unknown fields and validates booleans', () => {
    expect(notificationSettingsSchema.parse({ categories: { auth: false } }).categories).toEqual({
      auth: false,
      domains: true,
      sites: true,
      accounts: true,
    })
    expect(notificationSettingsSchema.safeParse({ categories: { auth: 'yes' } }).success).toBe(
      false,
    )
    expect(parseNotificationSettings({ enabled: true }).enabled).toBe(true)
    expect(parseNotificationSettings(JSON.stringify({ tzOffset: 480 })).tzOffset).toBe(480)
    const parsed = notificationSettingsSchema.parse({
      enabled: true,
      extra: 'dropped',
      categories: { auth: false, extra: true },
    })
    expect(parsed).toEqual({
      ...DEFAULT_NOTIFICATION_SETTINGS,
      enabled: true,
      categories: { auth: false, domains: true, sites: true, accounts: true },
    })
    expect('extra' in parsed).toBe(false)
    expect('extra' in parsed.categories).toBe(false)
  })
})

describe('expiry reminder rule', () => {
  it('exports the rule constants', () => {
    expect(EXPIRY_REMINDER_MILESTONE_DAYS).toEqual([30, 14])
    expect(EXPIRY_REMINDER_DAILY_WINDOW_DAYS).toBe(7)
  })

  it('reminds at milestones and daily within [-7, 7] only', () => {
    const expected: Record<number, boolean> = {
      31: false,
      30: true,
      15: false,
      14: true,
      8: false,
      7: true,
      0: true,
      [-1]: true,
      [-7]: true,
      [-8]: false,
    }
    for (const [daysLeft, remind] of Object.entries(expected)) {
      expect(shouldRemindExpiry(Number(daysLeft)), `daysLeft=${daysLeft}`).toBe(remind)
    }
    expect(shouldRemindExpiry(1.5)).toBe(false)
    expect(shouldRemindExpiry(Number.NaN)).toBe(false)
  })
})

describe('notification record constants and content contract', () => {
  it('exports the delivery constants with their exact values', () => {
    expect(NOTIFICATION_MAX_ATTEMPTS).toBe(5)
    expect(NOTIFICATION_TTL_MS).toBe(24 * 60 * 60 * 1000)
    expect(NOTIFICATION_STUCK_MS).toBe(5 * 60 * 1000)
    expect(NOTIFICATION_RETRY_DELAYS_MS).toHaveLength(4)
    expect(NOTIFICATION_RETRY_DELAYS_MS).toEqual([
      60 * 60 * 1000,
      2 * 60 * 60 * 1000,
      4 * 60 * 60 * 1000,
      8 * 60 * 60 * 1000,
    ])
  })

  it('accepts title, lines and optional url', () => {
    expect(
      notificationContentSchema.safeParse({ title: '到期提醒', lines: ['a.example'] }).success,
    ).toBe(true)
    expect(
      notificationContentSchema.safeParse({
        title: '操作通知',
        lines: [],
        url: 'https://loom.example.com/domains',
      }).success,
    ).toBe(true)
  })

  it('enforces line and line-count boundaries', () => {
    expect(
      notificationContentSchema.safeParse({
        title: '标题',
        lines: Array.from({ length: 200 }, () => 'x'.repeat(1000)),
      }).success,
    ).toBe(true)
    expect(
      notificationContentSchema.safeParse({
        title: '标题',
        lines: Array.from({ length: 201 }, () => 'x'),
      }).success,
    ).toBe(false)
    expect(
      notificationContentSchema.safeParse({ title: '标题', lines: ['x'.repeat(1001)] }).success,
    ).toBe(false)
  })

  it('rejects empty titles and invalid urls', () => {
    expect(notificationContentSchema.safeParse({ title: ' ', lines: [] }).success).toBe(false)
    expect(
      notificationContentSchema.safeParse({
        title: '标题',
        lines: ['x'],
        url: 'https://user:pass@loom.example.com',
      }).success,
    ).toBe(false)
    expect(
      notificationContentSchema.safeParse({ title: '标题', lines: ['x'], extra: 1 }).success,
    ).toBe(false)
  })
})
