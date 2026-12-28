import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  NotificationSettings,
  NotificationSettingsUpdateInput,
} from '@loom/contracts/notifications'
import { notificationSettingsQueryKey } from '@/api'
import { ApiError } from '@/api/client'
import { useNotificationSettings } from '../use-notification-settings'

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  setQueryData: vi.fn(),
  invalidateQueries: vi.fn(),
  update: vi.fn(),
  isPending: false,
  mutation: {} as {
    mutationFn?: (input: NotificationSettingsUpdateInput) => Promise<NotificationSettings>
    onSuccess?: () => void
    onError?: (error: unknown) => void
  },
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
  useMutation: (options: {
    mutationFn: (input: NotificationSettingsUpdateInput) => Promise<NotificationSettings>
    onSuccess: () => void
    onError: (error: unknown) => void
  }) => {
    mocks.mutation = options
    return { isPending: mocks.isPending, mutateAsync: mocks.mutateAsync }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  updateNotificationSettings: mocks.update,
}))
vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

const settings: NotificationSettings = {
  enabled: true,
  reminderTime: '09:00',
  tzOffset: 480,
  categories: { auth: true, domains: true, sites: true, accounts: true },
  siteUrl: 'https://loom.example',
}

const updateInput: NotificationSettingsUpdateInput = {
  enabled: settings.enabled,
  reminderTime: settings.reminderTime,
  categories: settings.categories,
  siteUrl: settings.siteUrl,
}

let captured:
  | {
      query: { data: unknown; isPending: boolean }
      save: (input: NotificationSettingsUpdateInput) => Promise<boolean>
      saving: boolean
    }
  | undefined

function Consumer() {
  captured = useNotificationSettings()
  return null
}

beforeEach(() => {
  mocks.mutateAsync.mockReset()
  mocks.setQueryData.mockClear()
  mocks.invalidateQueries.mockClear()
  mocks.update.mockReset()
  mocks.isPending = false
  mocks.toastSuccess.mockClear()
  mocks.toastError.mockClear()
  mocks.queryOptions = undefined
  captured = undefined
})

describe('useNotificationSettings', () => {
  it('queries notification settings with the shared query key', () => {
    renderToStaticMarkup(<Consumer />)

    expect(mocks.queryOptions?.queryKey).toEqual(notificationSettingsQueryKey)
    expect(notificationSettingsQueryKey).toEqual(['notification-settings'])
  })

  it('ignores repeated saves while a request is pending and allows retry after settle', async () => {
    let resolvePending: (() => void) | undefined
    mocks.mutateAsync.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvePending = resolve
        }),
    )
    renderToStaticMarkup(<Consumer />)

    const first = captured?.save(updateInput)
    const second = captured?.save(updateInput)
    await expect(second).resolves.toBe(false)
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1)
    expect(mocks.mutateAsync).toHaveBeenCalledWith(updateInput)

    resolvePending?.()
    await expect(first).resolves.toBe(true)
    const third = captured?.save(updateInput)
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2)
    resolvePending?.()
    await expect(third).resolves.toBe(true)
  })

  it('PUTs, invalidates and awaits refetch without writing the cache, then toasts', async () => {
    const saved = { ...settings, reminderTime: '08:00' }
    mocks.update.mockResolvedValue(saved)
    mocks.mutateAsync.mockResolvedValue(saved)
    renderToStaticMarkup(<Consumer />)

    await expect(mocks.mutation.mutationFn?.(updateInput)).resolves.toEqual(saved)
    expect(mocks.update).toHaveBeenCalledWith(updateInput)
    expect(mocks.update.mock.calls[0]?.[0]).not.toHaveProperty('tzOffset')
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: notificationSettingsQueryKey,
    })
    expect(mocks.setQueryData).not.toHaveBeenCalled()

    mocks.mutation.onSuccess?.()
    expect(mocks.setQueryData).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('通知设置已保存', { duration: 4000 })
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('resolves save as false and reports the mapped failure reason', async () => {
    const error = new ApiError(400, 'invalid_request')
    mocks.mutateAsync.mockRejectedValue(error)
    renderToStaticMarkup(<Consumer />)

    await expect(captured?.save(updateInput)).resolves.toBe(false)
    mocks.mutation.onError?.(error)
    expect(mocks.toastError).toHaveBeenCalledWith('保存通知设置失败', {
      description: '请求内容无效，请检查填写内容',
      duration: 6000,
    })
  })

  it.each([
    ['system_timezone_corrupted', '系统时区设置已损坏，请前往系统设置重新选择时区并保存'],
    ['system_timezone_unavailable', '系统时区暂时不可用，请稍后重试'],
  ])('reports %s in Chinese and keeps save false without a raw code', async (code, expected) => {
    const error = new ApiError(409, code)
    mocks.mutateAsync.mockRejectedValue(error)
    renderToStaticMarkup(<Consumer />)

    await expect(captured?.save(updateInput)).resolves.toBe(false)
    mocks.mutation.onError?.(error)

    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    expect(mocks.toastError).toHaveBeenCalledWith('保存通知设置失败', {
      description: expected,
      duration: 6000,
    })
    expect(JSON.stringify(mocks.toastError.mock.calls)).not.toContain(code)
    expect(JSON.stringify(mocks.toastError.mock.calls)).not.toContain('保存失败（')
  })

  it('skips the failure toast on 401 for the global session handler', () => {
    renderToStaticMarkup(<Consumer />)

    mocks.mutation.onError?.(new ApiError(401, 'unauthorized'))

    expect(mocks.toastError).not.toHaveBeenCalled()
  })
})
