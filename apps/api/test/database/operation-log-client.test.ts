import { Hono, type Context } from 'hono'
import { describe, expect, it } from 'vitest'
import {
  createOperationLogClientCollector,
  OPERATION_LOG_USER_AGENT_MAX_LENGTH,
  parseOperationLogClientIp,
  parseOperationLogUserAgent,
} from '../../src/modules/operation-logs/client.js'

const EMPTY_DEVICE = {
  device_type: null,
  browser: null,
  browser_version: null,
  os: null,
  os_version: null,
} as const

const probe = async (headers: Record<string, string> = {}): Promise<Context> => {
  const captured: Context[] = []
  const app = new Hono()
  app.use('*', async (c, next) => {
    captured.push(c)
    await next()
  })
  app.get('/probe', (c) => c.text('ok'))
  await app.request('/probe', { headers })
  const context = captured[0]
  if (!context) throw new Error('request context not captured')
  return context
}

describe('operation log client IP parsing', () => {
  it('accepts trimmed IPv4 and IPv6 addresses in common spellings', () => {
    expect(parseOperationLogClientIp('203.0.113.7')).toBe('203.0.113.7')
    expect(parseOperationLogClientIp('  203.0.113.7  ')).toBe('203.0.113.7')
    expect(parseOperationLogClientIp('\t203.0.113.7\t')).toBe('203.0.113.7')
    expect(parseOperationLogClientIp('2001:db8::1')).toBe('2001:db8::1')
    expect(parseOperationLogClientIp('2001:0DB8:0000:0000:0000:0000:0000:0001')).toBe(
      '2001:0DB8:0000:0000:0000:0000:0000:0001',
    )
    expect(parseOperationLogClientIp('::1')).toBe('::1')
    expect(parseOperationLogClientIp('::ffff:192.0.2.1')).toBe('::ffff:192.0.2.1')
  })

  it('degrades missing, malformed, multi-value and overlong values to null', () => {
    for (const raw of [
      undefined,
      '',
      '   ',
      'not-an-ip',
      '999.1.1.1',
      '203.0.113.7:443',
      '[::1]',
      '1.2.3.4, 5.6.7.8',
      'fe80::1%eth0',
      'Mozilla/5.0',
      '1'.repeat(46),
    ]) {
      expect(parseOperationLogClientIp(raw), JSON.stringify(raw)).toBeNull()
    }
    // 运行时非字符串（适配器或边界传错类型）同样安全降级，不抛异常。
    for (const raw of [null, 123, true, {}, ['203.0.113.7'], new String('203.0.113.7')]) {
      expect(parseOperationLogClientIp(raw), String(raw)).toBeNull()
    }
  })
})

describe('operation log User-Agent parsing', () => {
  it('maps common desktop browsers, operating systems and versions', () => {
    const cases: Array<[string, Record<string, string | null>]> = [
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36',
        {
          device_type: 'desktop',
          browser: 'chrome',
          browser_version: '131.0.6778.86',
          os: 'windows',
          os_version: '10.0',
        },
      ],
      [
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
        {
          device_type: 'desktop',
          browser: 'safari',
          browser_version: '17.5',
          os: 'macos',
          os_version: '10.15.7',
        },
      ],
      [
        'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
        {
          device_type: 'desktop',
          browser: 'firefox',
          browser_version: '133.0',
          os: 'linux',
          os_version: null,
        },
      ],
      [
        'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        {
          device_type: 'desktop',
          browser: 'chrome',
          browser_version: '131.0.0.0',
          os: 'chromeos',
          os_version: '14541.0.0',
        },
      ],
    ]
    for (const [ua, expected] of cases) {
      expect(parseOperationLogUserAgent(ua), ua).toEqual(expected)
    }
  })

  it('maps mobile phones and tablets without confusing WebKit tokens', () => {
    const cases: Array<[string, Record<string, string | null>]> = [
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        {
          device_type: 'mobile',
          browser: 'safari',
          browser_version: '17.5',
          os: 'ios',
          os_version: '17.5',
        },
      ],
      [
        'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
        {
          device_type: 'tablet',
          browser: 'safari',
          browser_version: '16.6',
          os: 'ios',
          os_version: '16.6',
        },
      ],
      [
        'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        {
          device_type: 'mobile',
          browser: 'chrome',
          browser_version: '131.0.0.0',
          os: 'android',
          os_version: '10',
        },
      ],
      [
        'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        {
          device_type: 'tablet',
          browser: 'chrome',
          browser_version: '131.0.0.0',
          os: 'android',
          os_version: '13',
        },
      ],
    ]
    for (const [ua, expected] of cases) {
      expect(parseOperationLogUserAgent(ua), ua).toEqual(expected)
    }
  })

  it('prefers confusing derived browsers over the Chrome or Safari token they embed', () => {
    const cases: Array<[string, string, string | null, string | null]> = [
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        'edge',
        '131.0.0.0',
        'windows',
      ],
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 EdgA/131.0.0.0',
        'edge',
        '131.0.0.0',
        'windows',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 EdgiOS/131.0.6778.86 Mobile/15E148 Safari/604.1',
        'edge',
        '131.0.6778.86',
        'ios',
      ],
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/117.0.0.0',
        'opera',
        '117.0.0.0',
        'windows',
      ],
      [
        'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
        'samsung',
        '27.0',
        'android',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.86 Mobile/15E148 Safari/604.1',
        'chrome',
        '131.0.6778.86',
        'ios',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/604.1',
        'firefox',
        '133.0',
        'ios',
      ],
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Vivaldi/6.9',
        'other',
        null,
        'windows',
      ],
      [
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 [FBAN/FB4A;FBAV/480.0.0.0]',
        'other',
        null,
        'android',
      ],
      [
        'Mozilla/5.0 (Linux; U; Android 4.0; en-us; Galaxy Nexus Build/IMM76D) AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30',
        'other',
        null,
        'android',
      ],
    ]
    for (const [ua, browser, browserVersion, os] of cases) {
      expect(parseOperationLogUserAgent(ua), ua).toMatchObject({
        browser,
        browser_version: browserVersion,
        os,
      })
    }
  })

  it('maps legacy Opera, unknown platforms and bots conservatively', () => {
    expect(
      parseOperationLogUserAgent(
        'Opera/9.80 (Windows NT 6.1; WOW64) Presto/2.12.388 Version/12.18',
      ),
    ).toEqual({
      device_type: 'desktop',
      browser: 'opera',
      browser_version: '12.18',
      os: 'windows',
      os_version: '6.1',
    })

    expect(
      parseOperationLogUserAgent(
        'Mozilla/5.0 (PlayStation 5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      ),
    ).toEqual({
      device_type: 'other',
      browser: 'other',
      browser_version: null,
      os: null,
      os_version: null,
    })

    for (const ua of [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
    ]) {
      expect(parseOperationLogUserAgent(ua), ua).toEqual({
        ...EMPTY_DEVICE,
        device_type: 'bot',
      })
    }
  })

  it('returns all nulls for missing, malformed, overlong and unreadable inputs', () => {
    for (const ua of [
      undefined,
      '',
      '   ',
      'not a user agent',
      'Mozilla/5.0',
      'curl/8.5.0',
      'Mozilla/5.0 (Windows NT 10.0)\u0000 Chrome/131.0.0.0',
      'Mozilla/5.0 (Windows NT 10.0)\nChrome/131.0.0.0',
      `Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 ${'x'.repeat(OPERATION_LOG_USER_AGENT_MAX_LENGTH)}`,
    ]) {
      expect(parseOperationLogUserAgent(ua), JSON.stringify(ua)).toEqual(EMPTY_DEVICE)
    }
  })

  it('drops invalid version tokens instead of over-inferring or breaking length rules', () => {
    expect(
      parseOperationLogUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/9999999.0 Safari/537.36',
      ),
    ).toEqual({
      device_type: 'desktop',
      browser: 'chrome',
      browser_version: null,
      os: 'windows',
      os_version: '10.0',
    })
    expect(
      parseOperationLogUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/1.2.3.4.5.6'),
    ).toMatchObject({ browser: 'chrome', browser_version: null })
  })
})

describe('operation log client collector', () => {
  it('collects trusted address and parsed UA per request without sharing state', async () => {
    const collector = createOperationLogClientCollector(() => '203.0.113.7')
    const context = await probe({
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'x-forwarded-for': '198.51.100.1',
    })
    expect(collector.fromRequest(context)).toEqual({
      client_ip: '203.0.113.7',
      device_type: 'desktop',
      browser: 'chrome',
      browser_version: '131.0.0.0',
      os: 'windows',
      os_version: '10.0',
    })
    expect(collector.fromTrustedAddress(context, '2001:db8::9').client_ip).toBe('2001:db8::9')
    expect(collector.fromTrustedAddress(context, 'invalid').client_ip).toBeNull()
  })

  it('degrades adapter failures and invalid addresses to null without throwing', async () => {
    const collector = createOperationLogClientCollector(() => {
      throw new Error('no connection info')
    })
    const context = await probe({ 'user-agent': 'curl/8.5.0' })
    expect(collector.fromRequest(context)).toEqual({
      client_ip: null,
      ...EMPTY_DEVICE,
    })
    const invalid = createOperationLogClientCollector(() => 'not-an-ip')
    expect(invalid.fromRequest(context).client_ip).toBeNull()
  })

  it('degrades runtime non-string adapter values to null without throwing', async () => {
    const nonStringIdentity = (() => 123) as unknown as () => string | undefined
    const collector = createOperationLogClientCollector(nonStringIdentity)
    const context = await probe({
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    })
    expect(collector.fromRequest(context)).toEqual({
      client_ip: null,
      device_type: 'desktop',
      browser: 'chrome',
      browser_version: '131.0.0.0',
      os: 'windows',
      os_version: '10.0',
    })
    expect(collector.fromTrustedAddress(context, 123 as unknown as string).client_ip).toBeNull()
  })
})
