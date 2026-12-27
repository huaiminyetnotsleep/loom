import { describe, expect, it } from 'vitest'
import {
  parseNotificationChannelConfig,
  type NotificationChannelDto,
  type NotificationChannelType,
} from '@loom/contracts/notifications'
import { ApiError } from '@/api/client'
import {
  CHANNEL_CONFIG_FIELDS,
  CHANNEL_TYPE_GUIDES,
  buildChannelConfig,
  buildChannelCreateInput,
  buildChannelEditPatch,
  buildChannelTestRequest,
  emptyChannelFormValues,
  firstChannelConfigErrorField,
  firstChannelFormErrorField,
  initialChannelFormValues,
  splitChannelFormError,
  validateChannelConfig,
  validateChannelForm,
  visibleChannelFormFields,
  withChannelTypeChanged,
  type NotificationChannelFormValues,
} from '../notification-channel-form'

const validValues: Record<NotificationChannelType, NotificationChannelFormValues> = {
  webhook: {
    ...emptyChannelFormValues(),
    name: ' 通用通知 ',
    url: ' https://example.com/hook ',
  },
  telegram: {
    ...emptyChannelFormValues(),
    name: '工作通知',
    botToken: ' 123456:ABC-def_1 ',
    chatId: ' -1001234567890 ',
  },
  discord: {
    ...emptyChannelFormValues(),
    name: 'Discord 频道',
    webhookUrl: ' https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz ',
  },
  feishu: {
    ...emptyChannelFormValues(),
    name: '飞书群',
    webhookUrl: ' https://open.feishu.cn/open-apis/bot/v2/hook/0123456789abcdef0123 ',
  },
  dingtalk: {
    ...emptyChannelFormValues(),
    name: '钉钉群',
    webhookUrl:
      ' https://oapi.dingtalk.com/robot/send?access_token=0123456789abcdef0123456789abcdef ',
  },
}

const channel: NotificationChannelDto = {
  id: 9,
  type: 'webhook',
  name: '通用通知',
  enabled: true,
  hint: '****1234',
  lastDelivery: null,
  createdAt: '2026-12-26T01:00:00.000Z',
  updatedAt: '2026-12-26T01:00:00.000Z',
}

describe('channel field definitions', () => {
  it('lists the expected labels in order for every channel type', () => {
    const labelsOf = (type: NotificationChannelType) =>
      CHANNEL_CONFIG_FIELDS[type].map((field) => field.label)

    expect(labelsOf('webhook')).toEqual(['接收地址', '签名密钥（选填）'])
    expect(labelsOf('telegram')).toEqual(['Bot Token', 'Chat ID'])
    expect(labelsOf('discord')).toEqual(['Webhook 地址'])
    expect(labelsOf('feishu')).toEqual(['Webhook 地址', '签名密钥（选填）'])
    expect(labelsOf('dingtalk')).toEqual(['Webhook 地址', '加签密钥（选填）'])
  })

  it('marks credential fields as sensitive and keeps URLs plain', () => {
    expect(CHANNEL_CONFIG_FIELDS.webhook.map((f) => f.key)).toEqual(['url', 'secret'])
    expect(CHANNEL_CONFIG_FIELDS.webhook[1]?.sensitive).toBe(true)
    expect(CHANNEL_CONFIG_FIELDS.telegram[0]?.sensitive).toBe(true)
    expect(CHANNEL_CONFIG_FIELDS.telegram[1]?.sensitive).toBeUndefined()
    expect(CHANNEL_CONFIG_FIELDS.discord[0]?.sensitive).toBeUndefined()
    expect(CHANNEL_CONFIG_FIELDS.feishu[1]?.sensitive).toBe(true)
    expect(CHANNEL_CONFIG_FIELDS.dingtalk[1]?.sensitive).toBe(true)
  })

  it('keeps Chat ID on the default keyboard so mobile users can type a leading minus', () => {
    const chatId = CHANNEL_CONFIG_FIELDS.telegram.find((field) => field.key === 'chatId')
    expect(chatId?.inputMode).toBeUndefined()
    expect(CHANNEL_CONFIG_FIELDS.webhook[0]?.inputMode).toBe('url')
  })

  it('provides setup guides for telegram, discord, feishu and dingtalk only', () => {
    expect(CHANNEL_TYPE_GUIDES.webhook).toEqual([])
    expect(CHANNEL_TYPE_GUIDES.telegram.join(' ')).toContain('@BotFather')
    expect(CHANNEL_TYPE_GUIDES.telegram.join(' ')).toContain('/newbot')
    expect(CHANNEL_TYPE_GUIDES.telegram.join(' ')).toContain('getUpdates')
    expect(CHANNEL_TYPE_GUIDES.telegram.join(' ')).toContain('result[].message.chat.id')
    expect(CHANNEL_TYPE_GUIDES.discord.join(' ')).toContain('整合')
    expect(CHANNEL_TYPE_GUIDES.feishu.join(' ')).toContain('自定义关键词')
    expect(CHANNEL_TYPE_GUIDES.feishu.join(' ')).toContain('签名校验')
    expect(CHANNEL_TYPE_GUIDES.dingtalk.join(' ')).toContain('加签')
    expect(CHANNEL_TYPE_GUIDES.dingtalk.join(' ')).toContain('不要选「自定义关键词」')
  })
})

describe('form value helpers', () => {
  it('returns an all-empty draft for creation', () => {
    expect(emptyChannelFormValues()).toEqual({
      name: '',
      url: '',
      secret: '',
      botToken: '',
      chatId: '',
      webhookUrl: '',
    })
    expect(initialChannelFormValues(null)).toEqual(emptyChannelFormValues())
  })

  it('fills only the name when editing — credentials are never echoed', () => {
    expect(initialChannelFormValues(channel)).toEqual({
      ...emptyChannelFormValues(),
      name: '通用通知',
    })
  })

  it('clears config fields but keeps the name when the type changes', () => {
    const next = withChannelTypeChanged({ ...validValues.telegram, secret: 'old-secret' })

    expect(next).toEqual({ ...emptyChannelFormValues(), name: '工作通知' })
  })
})

describe('validateChannelConfig', () => {
  it('accepts valid configs for every type', () => {
    for (const type of Object.keys(validValues) as NotificationChannelType[]) {
      expect(validateChannelConfig(type, validValues[type])).toEqual({})
    }
  })

  it('validates webhook URLs and optional secret', () => {
    const errors = validateChannelConfig('webhook', {
      ...validValues.webhook,
      url: 'http://localhost:3000/hook',
    })
    expect(errors.url).toBe('Webhook 地址不能指向本机、回环或链路本地主机')

    expect(
      validateChannelConfig('webhook', {
        ...validValues.webhook,
        url: 'https://user:pass@example.com/hook',
      }).url,
    ).toBe('Webhook 地址不能包含用户名或密码')
    expect(
      validateChannelConfig('webhook', { ...validValues.webhook, url: 'example.com/hook' }).url,
    ).toBe('Webhook 地址必须是 http:// 或 https:// 开头的完整网址')
    expect(validateChannelConfig('webhook', { ...validValues.webhook, url: '' }).url).toBe(
      '请输入接收地址',
    )
    expect(
      validateChannelConfig('webhook', {
        ...validValues.webhook,
        url: `https://example.com/${'a'.repeat(2040)}`,
      }).url,
    ).toBe('Webhook 地址最多 2048 个字符')
    expect(
      validateChannelConfig('webhook', { ...validValues.webhook, secret: 's'.repeat(201) }).secret,
    ).toBe('密钥最多 200 个字符')
    expect(
      validateChannelConfig('webhook', { ...validValues.webhook, secret: '  ' }).secret,
    ).toBeUndefined()
  })

  it('validates whsec_ webhook secrets as strict non-empty base64', () => {
    for (const secret of ['whsec_', 'whsec_abc', 'whsec_====', 'whsec_not!base64']) {
      expect(
        validateChannelConfig('webhook', { ...validValues.webhook, secret }).secret,
        secret,
      ).toBe('以 whsec_ 开头的签名密钥，后面必须是 Base64 编码的内容')
    }
    expect(
      validateChannelConfig('webhook', { ...validValues.webhook, secret: 'whsec_YWJjZA==' }),
    ).toEqual({})
    expect(
      validateChannelConfig('webhook', { ...validValues.webhook, secret: 'plain ! secret' }),
    ).toEqual({})
  })

  it('validates telegram token and chat id', () => {
    expect(
      validateChannelConfig('telegram', { ...validValues.telegram, botToken: '' }).botToken,
    ).toBe('请输入 Bot Token')
    expect(
      validateChannelConfig('telegram', { ...validValues.telegram, botToken: 'abc:def' }).botToken,
    ).toBe('Bot Token 格式无效')
    expect(
      validateChannelConfig('telegram', { ...validValues.telegram, chatId: 'abc' }).chatId,
    ).toBe('Chat ID 只能包含数字，可带负号')
    expect(validateChannelConfig('telegram', { ...validValues.telegram, chatId: '' }).chatId).toBe(
      '请输入 Chat ID',
    )
  })

  it('validates official webhook URLs for discord, feishu and dingtalk', () => {
    expect(
      validateChannelConfig('discord', {
        ...validValues.discord,
        webhookUrl: 'https://example.com/api/webhooks/1/abc',
      }).webhookUrl,
    ).toBe('Discord Webhook 地址格式无效')
    expect(
      validateChannelConfig('discord', {
        ...validValues.discord,
        webhookUrl: 'http://discord.com/api/webhooks/1/abc',
      }).webhookUrl,
    ).toBe('Discord Webhook 地址必须是 https:// 开头的完整网址')
    expect(
      validateChannelConfig('discord', {
        ...validValues.discord,
        webhookUrl: 'https://discord.com/api/webhooks/1/abc?wait=true',
      }).webhookUrl,
    ).toBe('Discord Webhook 地址格式无效')

    expect(
      validateChannelConfig('feishu', {
        ...validValues.feishu,
        webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/short',
      }).webhookUrl,
    ).toBe('飞书 Webhook 地址格式无效')
    expect(
      validateChannelConfig('feishu', {
        ...validValues.feishu,
        webhookUrl: 'https://open.larksuite.com/open-apis/bot/v2/hook/0123456789abcdef0123',
      }).webhookUrl,
    ).toBeUndefined()

    expect(
      validateChannelConfig('dingtalk', {
        ...validValues.dingtalk,
        webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=short',
      }).webhookUrl,
    ).toBe('钉钉 Webhook 地址格式无效')
    expect(
      validateChannelConfig('dingtalk', {
        ...validValues.dingtalk,
        webhookUrl:
          'https://oapi.dingtalk.com/robot/send?access_token=0123456789abcdef0123456789abcdef#x',
      }).webhookUrl,
    ).toBe('钉钉 Webhook 地址格式无效')
    expect(
      validateChannelConfig('dingtalk', {
        ...validValues.dingtalk,
        webhookUrl: 'https://example.com/robot/send?access_token=0123456789abcdef0123456789abcdef',
      }).webhookUrl,
    ).toBe('钉钉 Webhook 地址格式无效')
  })

  it('reports every invalid config field and treats whitespace-only required values as missing', () => {
    expect(
      validateChannelConfig('telegram', {
        ...validValues.telegram,
        botToken: '   ',
        chatId: 'abc',
      }),
    ).toEqual({
      botToken: '请输入 Bot Token',
      chatId: 'Chat ID 只能包含数字，可带负号',
    })
    expect(validateChannelConfig('discord', { ...validValues.discord, webhookUrl: '  ' })).toEqual({
      webhookUrl: '请输入Discord Webhook 地址',
    })
    expect(validateChannelConfig('feishu', { ...validValues.feishu, webhookUrl: '  ' })).toEqual({
      webhookUrl: '请输入飞书 Webhook 地址',
    })
    expect(
      validateChannelConfig('dingtalk', { ...validValues.dingtalk, webhookUrl: '  ' }),
    ).toEqual({ webhookUrl: '请输入钉钉 Webhook 地址' })
    expect(
      validateChannelConfig('webhook', { ...validValues.webhook, secret: 's'.repeat(200) }),
    ).toEqual({})
    expect(
      validateChannelConfig('webhook', { ...validValues.webhook, secret: 's'.repeat(201) }),
    ).toEqual({ secret: '密钥最多 200 个字符' })
  })
})

describe('validation parity with the contract parser', () => {
  const discordPath = '123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz'

  const cases: {
    name: string
    type: NotificationChannelType
    patch: Partial<NotificationChannelFormValues>
    accept: boolean
  }[] = [
    {
      name: 'Discord URL with explicit :443',
      type: 'discord',
      patch: { webhookUrl: `https://discord.com:443/api/webhooks/${discordPath}` },
      accept: true,
    },
    {
      name: 'Discord URL with uppercase protocol and domain',
      type: 'discord',
      patch: { webhookUrl: `HTTPS://DISCORD.COM/api/webhooks/${discordPath}` },
      accept: true,
    },
    {
      name: 'Discord URL with leading and trailing spaces',
      type: 'discord',
      patch: { webhookUrl: `  https://discord.com/api/webhooks/${discordPath}  ` },
      accept: true,
    },
    {
      name: 'Telegram negative 20-digit Chat ID',
      type: 'telegram',
      patch: { chatId: '-10012345678901234567' },
      accept: true,
    },
    {
      name: 'Feishu token with 16 characters',
      type: 'feishu',
      patch: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/0123456789abcdef' },
      accept: true,
    },
    {
      name: 'Feishu token with 64 characters',
      type: 'feishu',
      patch: {
        webhookUrl: `https://open.feishu.cn/open-apis/bot/v2/hook/${'a'.repeat(64)}`,
      },
      accept: true,
    },
    {
      name: 'Dingtalk token with 16 characters',
      type: 'dingtalk',
      patch: {
        webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=0123456789abcdef',
      },
      accept: true,
    },
    {
      name: 'Dingtalk token with 128 characters',
      type: 'dingtalk',
      patch: {
        webhookUrl: `https://oapi.dingtalk.com/robot/send?access_token=${'a'.repeat(128)}`,
      },
      accept: true,
    },
    {
      name: 'Webhook URL on a LAN address',
      type: 'webhook',
      patch: { url: 'http://192.168.1.10:5678/x' },
      accept: true,
    },
    {
      name: 'Webhook URL on a container hostname',
      type: 'webhook',
      patch: { url: 'http://n8n:5678/webhook' },
      accept: true,
    },
    {
      name: 'Webhook URL pointing at localhost',
      type: 'webhook',
      patch: { url: 'http://localhost:5678/x' },
      accept: false,
    },
    {
      name: 'Webhook URL with username and password',
      type: 'webhook',
      patch: { url: 'https://user:pass@example.com/hook' },
      accept: false,
    },
    {
      name: 'Discord URL using http',
      type: 'discord',
      patch: { webhookUrl: `http://discord.com/api/webhooks/${discordPath}` },
      accept: false,
    },
    {
      name: 'Feishu token with 15 characters',
      type: 'feishu',
      patch: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/0123456789abcde' },
      accept: false,
    },
    {
      name: 'Feishu token with 65 characters',
      type: 'feishu',
      patch: {
        webhookUrl: `https://open.feishu.cn/open-apis/bot/v2/hook/${'a'.repeat(65)}`,
      },
      accept: false,
    },
    {
      name: 'Dingtalk token with 15 characters',
      type: 'dingtalk',
      patch: {
        webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=0123456789abcde',
      },
      accept: false,
    },
    {
      name: 'Dingtalk token with 129 characters',
      type: 'dingtalk',
      patch: {
        webhookUrl: `https://oapi.dingtalk.com/robot/send?access_token=${'a'.repeat(129)}`,
      },
      accept: false,
    },
    {
      name: 'Discord path prefix followed by ..',
      type: 'discord',
      patch: { webhookUrl: 'https://discord.com/api/webhooks/../123/abc' },
      accept: false,
    },
    {
      name: 'Discord path prefix followed by @',
      type: 'discord',
      patch: { webhookUrl: 'https://discord.com/api/webhooks/@123/abc' },
      accept: false,
    },
    {
      name: 'Discord URL with a non-default port',
      type: 'discord',
      patch: { webhookUrl: `https://discord.com:8443/api/webhooks/${discordPath}` },
      accept: false,
    },
    {
      name: 'Feishu URL on the larksuite host',
      type: 'feishu',
      patch: {
        webhookUrl: 'https://open.larksuite.com/open-apis/bot/v2/hook/0123456789abcdef0123',
      },
      accept: true,
    },
    {
      name: 'Dingtalk URL with an extra query parameter',
      type: 'dingtalk',
      patch: {
        webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=0123456789abcdef&extra=1',
      },
      accept: false,
    },
    {
      name: 'Webhook URL at the 2048 character limit',
      type: 'webhook',
      patch: { url: `https://example.com/${'a'.repeat(2028)}` },
      accept: true,
    },
    {
      name: 'Webhook URL over the 2048 character limit',
      type: 'webhook',
      patch: { url: `https://example.com/${'a'.repeat(2029)}` },
      accept: false,
    },
    {
      name: 'Webhook URL with a trailing-dot localhost host',
      type: 'webhook',
      patch: { url: 'http://localhost./hook' },
      accept: false,
    },
    {
      name: 'Webhook URL with a decimal IPv4 host',
      type: 'webhook',
      patch: { url: 'http://2130706433/hook' },
      accept: false,
    },
    {
      name: 'Telegram Bot Token at the 512 character limit',
      type: 'telegram',
      patch: { botToken: `123:${'a'.repeat(508)}` },
      accept: true,
    },
    {
      name: 'Telegram Bot Token over the 512 character limit',
      type: 'telegram',
      patch: { botToken: `123:${'a'.repeat(509)}` },
      accept: false,
    },
    {
      name: 'Telegram Chat ID with a leading plus sign',
      type: 'telegram',
      patch: { chatId: '+123456' },
      accept: false,
    },
    {
      name: 'Telegram Chat ID at the 64 character limit',
      type: 'telegram',
      patch: { chatId: `-${'1'.repeat(63)}` },
      accept: true,
    },
    {
      name: 'Telegram Chat ID over the 64 character limit',
      type: 'telegram',
      patch: { chatId: `-${'1'.repeat(64)}` },
      accept: false,
    },
    {
      name: 'Webhook whsec_ secret with valid base64',
      type: 'webhook',
      patch: { secret: 'whsec_YWJjZA==' },
      accept: true,
    },
    {
      name: 'Webhook whsec_ secret with invalid characters',
      type: 'webhook',
      patch: { secret: 'whsec_not!base64' },
      accept: false,
    },
    {
      name: 'Webhook whsec_ secret with invalid length',
      type: 'webhook',
      patch: { secret: 'whsec_abc' },
      accept: false,
    },
    {
      name: 'Webhook whsec_ prefix with empty encoded content',
      type: 'webhook',
      patch: { secret: 'whsec_' },
      accept: false,
    },
    {
      name: 'Webhook plain secret that only contains whsec in the middle',
      type: 'webhook',
      patch: { secret: 'plain-whsec_value' },
      accept: true,
    },
  ]

  it.each(cases)('$name: frontend and contract agree', ({ type, patch, accept }) => {
    const values = { ...validValues[type], ...patch }
    const frontendAccepts = Object.keys(validateChannelConfig(type, values)).length === 0
    const contractAccepts = parseNotificationChannelConfig(
      type,
      buildChannelConfig(type, values),
    ).success

    expect(frontendAccepts, 'frontend validation').toBe(accept)
    expect(contractAccepts, 'contract parser').toBe(accept)
    expect(frontendAccepts).toBe(contractAccepts)
  })
})

describe('splitChannelFormError', () => {
  const visible = ['name', 'url'] as const

  it('maps invalid_request details to fields using raw or config-prefixed paths', () => {
    const split = splitChannelFormError(
      new ApiError(400, 'invalid_request', [
        { path: 'name', message: '渠道名称已存在' },
        { path: 'config.url', message: '接收地址不可用' },
        { path: 'config.url', message: '第二条应被忽略' },
      ]),
      '保存失败',
      visible,
    )

    expect(split).toEqual({
      fields: { name: '渠道名称已存在', url: '接收地址不可用' },
      message: null,
    })
  })

  it('falls back to the general message when any detail path cannot be mapped', () => {
    const split = splitChannelFormError(
      new ApiError(400, 'invalid_request', [
        { path: 'name', message: '渠道名称已存在' },
        { path: 'config.unknown', message: '未知字段错误' },
      ]),
      '保存失败',
      visible,
    )

    expect(split).toEqual({
      fields: { name: '渠道名称已存在' },
      message: '请求内容无效，请检查填写内容',
    })
  })

  it('does not map details for fields that are currently hidden', () => {
    const hiddenOnly = splitChannelFormError(
      new ApiError(400, 'invalid_request', [{ path: 'config.url', message: '接收地址不可用' }]),
      '请求失败',
      ['name'],
    )
    expect(hiddenOnly).toEqual({
      fields: {},
      message: '请求内容无效，请检查填写内容',
    })

    const mixed = splitChannelFormError(
      new ApiError(400, 'invalid_request', [
        { path: 'name', message: '渠道名称已存在' },
        { path: 'config.url', message: '接收地址不可用' },
      ]),
      '请求失败',
      ['name'],
    )
    expect(mixed).toEqual({
      fields: { name: '渠道名称已存在' },
      message: '请求内容无效，请检查填写内容',
    })
  })

  it('keeps the general error rules for non-invalid_request or missing details', () => {
    expect(splitChannelFormError(new ApiError(500, 'internal_error'), '保存失败', visible)).toEqual(
      {
        fields: {},
        message: '保存失败（internal_error）',
      },
    )
    expect(
      splitChannelFormError(new ApiError(400, 'invalid_request', []), '保存失败', visible),
    ).toEqual({
      fields: {},
      message: '请求内容无效，请检查填写内容',
    })
    expect(splitChannelFormError(new Error('boom'), '测试失败', visible)).toEqual({
      fields: {},
      message: '网络错误，请重试',
    })
  })
})

describe('validateChannelForm', () => {
  it('requires a channel name even when config validation is skipped', () => {
    expect(
      validateChannelForm(
        'webhook',
        { ...emptyChannelFormValues(), name: '  ' },
        { requireConfig: false },
      ),
    ).toEqual({
      name: '请输入渠道名称',
    })
    expect(
      validateChannelForm(
        'webhook',
        { ...emptyChannelFormValues(), name: 'n'.repeat(51) },
        { requireConfig: false },
      ),
    ).toEqual({ name: '渠道名称最多 50 个字符' })
  })

  it('validates config only when requireConfig is true', () => {
    const values = { ...emptyChannelFormValues(), name: '名称' }
    expect(validateChannelForm('webhook', values, { requireConfig: false })).toEqual({})
    expect(validateChannelForm('webhook', values)).toEqual({
      url: '请输入接收地址',
    })
  })

  it('lists the fields currently shown for the form state', () => {
    expect(visibleChannelFormFields(null, true)).toEqual(['name'])
    expect(visibleChannelFormFields('webhook', false)).toEqual(['name'])
    expect(visibleChannelFormFields('webhook', true)).toEqual(['name', 'url', 'secret'])
    expect(visibleChannelFormFields('telegram', true)).toEqual(['name', 'botToken', 'chatId'])
  })

  it('reports the first erroneous field in visual order', () => {
    const errors = validateChannelForm('telegram', emptyChannelFormValues())

    expect(firstChannelFormErrorField('telegram', errors)).toBe('name')
    expect(firstChannelFormErrorField('telegram', { ...errors, name: undefined })).toBe('botToken')
    expect(firstChannelConfigErrorField('telegram', errors)).toBe('botToken')
    expect(firstChannelFormErrorField(null, { name: 'x' })).toBe('name')
    expect(firstChannelFormErrorField(null, { url: 'x' })).toBeNull()
    expect(firstChannelConfigErrorField('webhook', {})).toBeNull()
  })
})

describe('request builders', () => {
  it('builds trimmed configs per channel type and omits empty optional secrets', () => {
    expect(buildChannelConfig('webhook', validValues.webhook)).toEqual({
      url: 'https://example.com/hook',
    })
    expect(
      buildChannelConfig('webhook', { ...validValues.webhook, secret: '  top-secret ' }),
    ).toEqual({ url: 'https://example.com/hook', secret: 'top-secret' })
    expect(buildChannelConfig('telegram', validValues.telegram)).toEqual({
      botToken: '123456:ABC-def_1',
      chatId: '-1001234567890',
    })
    expect(buildChannelConfig('discord', validValues.discord)).toEqual({
      webhookUrl: 'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz',
    })
    expect(buildChannelConfig('feishu', validValues.feishu)).toEqual({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/0123456789abcdef0123',
    })
    expect(
      buildChannelConfig('feishu', { ...validValues.feishu, secret: ' feishu-secret ' }),
    ).toEqual({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/0123456789abcdef0123',
      secret: 'feishu-secret',
    })
    expect(buildChannelConfig('dingtalk', validValues.dingtalk)).toEqual({
      webhookUrl:
        'https://oapi.dingtalk.com/robot/send?access_token=0123456789abcdef0123456789abcdef',
    })
    expect(buildChannelConfig('dingtalk', { ...validValues.dingtalk, secret: ' SECabc ' })).toEqual(
      {
        webhookUrl:
          'https://oapi.dingtalk.com/robot/send?access_token=0123456789abcdef0123456789abcdef',
        secret: 'SECabc',
      },
    )
  })

  it('builds create inputs with type, trimmed name and config for each type', () => {
    expect(buildChannelCreateInput('webhook', validValues.webhook)).toEqual({
      type: 'webhook',
      name: '通用通知',
      enabled: true,
      config: { url: 'https://example.com/hook' },
    })
    expect(buildChannelCreateInput('telegram', validValues.telegram)).toEqual({
      type: 'telegram',
      name: '工作通知',
      enabled: true,
      config: { botToken: '123456:ABC-def_1', chatId: '-1001234567890' },
    })
    expect(buildChannelCreateInput('discord', validValues.discord)).toEqual({
      type: 'discord',
      name: 'Discord 频道',
      enabled: true,
      config: {
        webhookUrl:
          'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz',
      },
    })
    expect(buildChannelCreateInput('feishu', validValues.feishu)).toEqual({
      type: 'feishu',
      name: '飞书群',
      enabled: true,
      config: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/0123456789abcdef0123' },
    })
    expect(buildChannelCreateInput('dingtalk', validValues.dingtalk)).toEqual({
      type: 'dingtalk',
      name: '钉钉群',
      enabled: true,
      config: {
        webhookUrl:
          'https://oapi.dingtalk.com/robot/send?access_token=0123456789abcdef0123456789abcdef',
      },
    })
  })

  it('builds test requests with type and config only', () => {
    expect(buildChannelTestRequest('webhook', validValues.webhook)).toEqual({
      type: 'webhook',
      config: { url: 'https://example.com/hook' },
    })
    expect(buildChannelTestRequest('telegram', validValues.telegram)).toEqual({
      type: 'telegram',
      config: { botToken: '123456:ABC-def_1', chatId: '-1001234567890' },
    })
    expect(buildChannelTestRequest('discord', validValues.discord)).toEqual({
      type: 'discord',
      config: {
        webhookUrl:
          'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz',
      },
    })
    expect(buildChannelTestRequest('feishu', validValues.feishu)).toEqual({
      type: 'feishu',
      config: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/0123456789abcdef0123' },
    })
    expect(buildChannelTestRequest('dingtalk', validValues.dingtalk)).toEqual({
      type: 'dingtalk',
      config: {
        webhookUrl:
          'https://oapi.dingtalk.com/robot/send?access_token=0123456789abcdef0123456789abcdef',
      },
    })
  })

  it('builds edit patches with only changed fields and returns null when nothing changed', () => {
    const unchanged = initialChannelFormValues(channel)
    expect(buildChannelEditPatch(channel, unchanged, false)).toBeNull()

    expect(buildChannelEditPatch(channel, { ...unchanged, name: ' 新名称 ' }, false)).toEqual({
      name: '新名称',
    })

    const replaced = buildChannelEditPatch(
      channel,
      { ...validValues.webhook, name: '通用通知' },
      true,
    )
    expect(replaced).toEqual({ config: { url: 'https://example.com/hook' } })

    const renamedAndReplaced = buildChannelEditPatch(
      channel,
      { ...validValues.webhook, name: '新名称', secret: ' sec ' },
      true,
    )
    expect(renamedAndReplaced).toEqual({
      name: '新名称',
      config: { url: 'https://example.com/hook', secret: 'sec' },
    })
  })
})
