import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationSettings } from '@loom/contracts/notifications'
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
    mutationFn?: (input: NotificationSettings) => Promise<NotificationSettings>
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
    mutationFn: (input: NotificationSettings) => Promise<NotificationSettings>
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

let captured:
  | {
      query: { data: unknown; isPending: boolean }
      save: (input: NotificationSettings) => Promise<boolean>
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

    const first = captured?.save(settings)
    const second = captured?.save(settings)
    await expect(second).resolves.toBe(false)
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1)
    expect(mocks.mutateAsync).toHaveBeenCalledWith(settings)

    resolvePending?.()
    await expect(first).resolves.toBe(true)
    const third = captured?.save(settings)
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2)
    resolvePending?.()
    await expect(third).resolves.toBe(true)
  })

  it('PUTs, invalidates and awaits refetch without writing the cache, then toasts', async () => {
    const saved = { ...settings, reminderTime: '08:00' }
    mocks.update.mockResolvedValue(saved)
    mocks.mutateAsync.mockResolvedValue(saved)
    renderToStaticMarkup(<Consumer />)

    await expect(mocks.mutation.mutationFn?.(settings)).resolves.toEqual(saved)
    expect(mocks.update).toHaveBeenCalledWith(settings)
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

    await expect(captured?.save(settings)).resolves.toBe(false)
    mocks.mutation.onError?.(error)
    expect(mocks.toastError).toHaveBeenCalledWith('保存通知设置失败', {
      description: '请求内容无效，请检查填写内容',
      duration: 6000,
    })
  })

  it('skips the failure toast on 401 for the global session handler', () => {
    renderToStaticMarkup(<Consumer />)

    mocks.mutation.onError?.(new ApiError(401, 'unauthorized'))

    expect(mocks.toastError).not.toHaveBeenCalled()
  })
})
