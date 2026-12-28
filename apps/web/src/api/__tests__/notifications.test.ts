import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  NotificationChannelCreateInput,
  NotificationChannelDto,
  NotificationChannelListDto,
  NotificationChannelPatch,
  NotificationChannelTestRequest,
  NotificationChannelTestResultDto,
  NotificationSettings,
  NotificationSettingsUpdateInput,
} from '@loom/contracts/notifications'
import {
  createNotificationChannel,
  getNotificationSettings,
  listNotificationChannels,
  notificationChannelsQueryKey,
  notificationSettingsQueryKey,
  removeNotificationChannel,
  testNotificationChannel,
  testNotificationChannelDraft,
  updateNotificationChannel,
  updateNotificationSettings,
} from '../notifications'
import { ApiError } from '../client'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const settings: NotificationSettings = {
  enabled: true,
  reminderTime: '09:00',
  tzOffset: 480,
  categories: { auth: true, domains: true, sites: false, accounts: true },
  siteUrl: 'https://loom.example',
}

const channel: NotificationChannelDto = {
  id: 7,
  type: 'telegram',
  name: '工作通知',
  enabled: true,
  hint: '****1234',
  lastDelivery: { status: 'sent', at: '2026-12-27T01:00:00.000Z', error: null },
  createdAt: '2026-12-26T01:00:00.000Z',
  updatedAt: '2026-12-27T01:00:00.000Z',
}

const fetchArgs = (fetchMock: ReturnType<typeof vi.fn>, call = 0) =>
  fetchMock.mock.calls[call] as [string, RequestInit]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('notification query keys', () => {
  it('uses separate stable keys for settings and channels', () => {
    expect(notificationSettingsQueryKey).toEqual(['notification-settings'])
    expect(notificationChannelsQueryKey).toEqual(['notification-channels'])
    expect(notificationSettingsQueryKey).not.toEqual(notificationChannelsQueryKey)
  })
})

describe('notification settings requests', () => {
  it('GETs notification settings', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, settings))
    vi.stubGlobal('fetch', fetchMock)

    await expect(getNotificationSettings()).resolves.toEqual(settings)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/notification-settings')
    expect(init.credentials).toBe('same-origin')
    expect(init.method).toBeUndefined()
    expect(init.body).toBeUndefined()
  })

  it('PUTs settings without a browser tzOffset and returns the server settings', async () => {
    const saved = { ...settings, reminderTime: '08:30', siteUrl: null, tzOffset: 0 }
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, saved))
    vi.stubGlobal('fetch', fetchMock)

    const input: NotificationSettingsUpdateInput = {
      enabled: true,
      reminderTime: '08:30',
      categories: settings.categories,
      siteUrl: null,
    }
    await expect(updateNotificationSettings(input)).resolves.toEqual(saved)

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/notification-settings')
    expect(init.method).toBe('PUT')
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(body).toEqual(input)
    expect(body).not.toHaveProperty('tzOffset')
    expect(init.headers).toMatchObject({ 'content-type': 'application/json' })
  })
})

describe('notification channel requests', () => {
  it('GETs the channel list', async () => {
    const list: NotificationChannelListDto = { channels: [channel] }
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, list))
    vi.stubGlobal('fetch', fetchMock)

    await expect(listNotificationChannels()).resolves.toEqual(list)

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/notification-channels')
    expect(init.method).toBeUndefined()
    expect(init.credentials).toBe('same-origin')
  })

  it('POSTs a new channel with type, name and config', async () => {
    const input: NotificationChannelCreateInput = {
      type: 'webhook',
      name: '通知地址',
      enabled: true,
      config: { url: 'https://example.com/hook', secret: 's3cret' },
    }
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, channel))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createNotificationChannel(input)).resolves.toEqual(channel)

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/notification-channels')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual(input)
  })

  it('PATCHes only the provided fields', async () => {
    const patch: NotificationChannelPatch = { enabled: false }
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ...channel, enabled: false }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(updateNotificationChannel(7, patch)).resolves.toMatchObject({ enabled: false })

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/notification-channels/7')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(String(init.body))).toEqual(patch)
  })

  it('DELETEs a channel and resolves with no content', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(removeNotificationChannel(7)).resolves.toBeUndefined()

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/notification-channels/7')
    expect(init.method).toBe('DELETE')
    expect(init.body).toBeUndefined()
  })

  it('POSTs a draft test request without persisting it', async () => {
    const input: NotificationChannelTestRequest = {
      type: 'telegram',
      config: { botToken: '123456:ABC-DEF', chatId: '-100123' },
    }
    const result: NotificationChannelTestResultDto = { ok: true }
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, result))
    vi.stubGlobal('fetch', fetchMock)

    await expect(testNotificationChannelDraft(input)).resolves.toEqual(result)

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/notification-channels/test')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual(input)
  })

  it('POSTs a saved-channel test without a request body', async () => {
    const result: NotificationChannelTestResultDto = {
      ok: false,
      error: 'rejected',
    }
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, result))
    vi.stubGlobal('fetch', fetchMock)

    await expect(testNotificationChannel(7)).resolves.toEqual(result)

    const [url, init] = fetchArgs(fetchMock)
    expect(url).toBe('/api/notification-channels/7/test')
    expect(init.method).toBe('POST')
    expect(init.body).toBeUndefined()
    expect(init.headers).toEqual({})
  })

  it('surfaces a missing channel as ApiError with channel_not_found', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(404, { error: 'channel_not_found' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(testNotificationChannel(99)).rejects.toMatchObject({
      status: 404,
      code: 'channel_not_found',
    })
    await expect(updateNotificationChannel(99, { name: 'x' })).rejects.toBeInstanceOf(ApiError)
  })
})
