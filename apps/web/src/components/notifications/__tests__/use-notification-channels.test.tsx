import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationChannelDto } from '@loom/contracts/notifications'
import { notificationChannelsQueryKey } from '@/api'
import { ApiError } from '@/api/client'
import { useNotificationChannels } from '../use-notification-channels'

const mocks = vi.hoisted(() => ({
  setQueryData: vi.fn(),
  invalidateQueries: vi.fn(),
  update: vi.fn(),
  testById: vi.fn(),
  toggleMutation: {} as {
    mutationFn?: (variables: {
      channel: NotificationChannelDto
      enabled: boolean
    }) => Promise<unknown>
    onSuccess?: (
      updated: NotificationChannelDto,
      variables: { channel: NotificationChannelDto; enabled: boolean },
    ) => void
    onError?: (
      error: unknown,
      variables: { channel: NotificationChannelDto; enabled: boolean },
    ) => void
    onSettled?: (
      data: unknown,
      error: unknown,
      variables: { channel: NotificationChannelDto; enabled: boolean },
    ) => void
  },
  testMutation: {} as {
    mutationFn?: (channel: NotificationChannelDto) => Promise<unknown>
    onSuccess?: (
      result: { ok: true } | { ok: false; error: string },
      channel: NotificationChannelDto,
    ) => void
    onError?: (error: unknown, channel: NotificationChannelDto) => void
    onSettled?: (data: unknown, error: unknown, channel: NotificationChannelDto) => void
  },
  mutateToggle: vi.fn(),
  mutateTest: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  queryOptions: undefined as { queryKey?: readonly unknown[] } | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    setQueryData: mocks.setQueryData,
    invalidateQueries: mocks.invalidateQueries,
  }),
  useQuery: (options: { queryKey?: readonly unknown[] }) => {
    mocks.queryOptions = options
    return { data: undefined, isPending: true }
  },
  useMutation: (options: unknown) => {
    // 两个 mutation 按调用顺序依次注册
    if (!mocks.toggleMutation.mutationFn) {
      mocks.toggleMutation = options as typeof mocks.toggleMutation
      return { mutate: mocks.mutateToggle }
    }
    mocks.testMutation = options as typeof mocks.testMutation
    return { mutate: mocks.mutateTest }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  updateNotificationChannel: mocks.update,
  testNotificationChannel: mocks.testById,
}))
vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

const channel: NotificationChannelDto = {
  id: 3,
  type: 'webhook',
  name: '通用通知',
  enabled: true,
  hint: '****1234',
  lastDelivery: null,
  createdAt: '2026-12-26T01:00:00.000Z',
  updatedAt: '2026-12-26T01:00:00.000Z',
}

let captured:
  | {
      query: unknown
      togglingIds: ReadonlySet<number>
      testingIds: ReadonlySet<number>
      toggleChannel: (channel: NotificationChannelDto, enabled: boolean) => boolean
      testChannel: (channel: NotificationChannelDto) => boolean
    }
  | undefined

function Consumer() {
  captured = useNotificationChannels()
  return null
}

beforeEach(() => {
  mocks.setQueryData.mockClear()
  mocks.invalidateQueries.mockClear()
  mocks.update.mockReset()
  mocks.testById.mockReset()
  mocks.mutateToggle.mockClear()
  mocks.mutateTest.mockClear()
  mocks.toastSuccess.mockClear()
  mocks.toastError.mockClear()
  mocks.queryOptions = undefined
  mocks.toggleMutation = {}
  mocks.testMutation = {}
  captured = undefined
})

describe('useNotificationChannels', () => {
  it('queries the channel list with the shared key', () => {
    renderToStaticMarkup(<Consumer />)

    expect(mocks.queryOptions?.queryKey).toEqual(notificationChannelsQueryKey)
    expect(notificationChannelsQueryKey).toEqual(['notification-channels'])
  })

  it('blocks duplicate toggles and tests for the same channel until settled', () => {
    renderToStaticMarkup(<Consumer />)

    expect(captured?.toggleChannel(channel, false)).toBe(true)
    expect(captured?.toggleChannel(channel, false)).toBe(false)
    expect(mocks.mutateToggle).toHaveBeenCalledTimes(1)
    expect(mocks.mutateToggle).toHaveBeenCalledWith({ channel, enabled: false })

    expect(captured?.testChannel(channel)).toBe(true)
    expect(captured?.testChannel(channel)).toBe(false)
    expect(mocks.mutateTest).toHaveBeenCalledTimes(1)

    // 结算后同一渠道可以再次触发
    mocks.toggleMutation.onSettled?.(undefined, undefined, { channel, enabled: false })
    mocks.testMutation.onSettled?.(undefined, undefined, channel)
    expect(captured?.toggleChannel(channel, true)).toBe(true)
    expect(captured?.testChannel(channel)).toBe(true)
  })

  it('PATCHes enabled, invalidates and awaits the list without writing the cache', async () => {
    const updated = { ...channel, enabled: false }
    mocks.update.mockResolvedValue(updated)
    renderToStaticMarkup(<Consumer />)

    await expect(mocks.toggleMutation.mutationFn?.({ channel, enabled: false })).resolves.toEqual(
      updated,
    )
    expect(mocks.update).toHaveBeenCalledWith(channel.id, { enabled: false })
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: notificationChannelsQueryKey,
    })
    expect(mocks.setQueryData).not.toHaveBeenCalled()

    mocks.toggleMutation.onSuccess?.(updated, { channel, enabled: false })
    expect(mocks.setQueryData).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已停用渠道「通用通知」', { duration: 4000 })
  })

  it('reports toggle failures, refreshing when the channel is gone and skipping 401', () => {
    renderToStaticMarkup(<Consumer />)

    mocks.toggleMutation.onError?.(new ApiError(429, 'rate_limited'), { channel, enabled: false })
    expect(mocks.toastError).toHaveBeenCalledWith('停用渠道「通用通知」失败', {
      description: '发送过于频繁，已被对方限流，请稍后再试',
      duration: 6000,
    })
    expect(mocks.invalidateQueries).not.toHaveBeenCalled()

    mocks.toastError.mockClear()
    mocks.toggleMutation.onError?.(new ApiError(404, 'channel_not_found'), {
      channel,
      enabled: true,
    })
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: notificationChannelsQueryKey,
    })
    expect(mocks.toastError).toHaveBeenCalledWith('启用渠道「通用通知」失败', {
      description: '通知渠道不存在或已被删除',
      duration: 6000,
    })

    mocks.toastError.mockClear()
    mocks.toggleMutation.onError?.(new ApiError(401, 'unauthorized'), {
      channel,
      enabled: true,
    })
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('tests a saved channel and toasts success or the mapped delivery failure', async () => {
    mocks.testById.mockResolvedValue({ ok: false, error: 'timeout' })
    renderToStaticMarkup(<Consumer />)

    await expect(mocks.testMutation.mutationFn?.(channel)).resolves.toEqual({
      ok: false,
      error: 'timeout',
    })
    expect(mocks.testById).toHaveBeenCalledWith(channel.id)

    mocks.testMutation.onSuccess?.({ ok: true }, channel)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已向「通用通知」发送测试消息', {
      duration: 4000,
    })

    mocks.testMutation.onSuccess?.({ ok: false, error: 'rejected' }, channel)
    expect(mocks.toastError).toHaveBeenCalledWith('向「通用通知」发送测试消息失败', {
      description: '对方拒绝了请求，请检查凭据或地址是否有效',
      duration: 6000,
    })
  })

  it('reports test request errors, refreshing when the channel is gone and skipping 401', () => {
    renderToStaticMarkup(<Consumer />)

    mocks.testMutation.onError?.(new ApiError(404, 'channel_not_found'), channel)
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: notificationChannelsQueryKey,
    })
    expect(mocks.toastError).toHaveBeenCalledWith('向「通用通知」发送测试消息失败', {
      description: '通知渠道不存在或已被删除',
      duration: 6000,
    })

    mocks.toastError.mockClear()
    mocks.testMutation.onError?.(new Error('offline'), channel)
    expect(mocks.toastError).toHaveBeenCalledWith('向「通用通知」发送测试消息失败', {
      description: '网络错误，请重试',
      duration: 6000,
    })

    mocks.toastError.mockClear()
    mocks.testMutation.onError?.(new ApiError(401, 'unauthorized'), channel)
    expect(mocks.toastError).not.toHaveBeenCalled()
  })
})
