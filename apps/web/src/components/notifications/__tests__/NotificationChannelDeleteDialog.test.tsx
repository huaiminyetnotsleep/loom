import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { notificationChannelsQueryKey } from '@/api'
import { ApiError } from '@/api/client'
import { NotificationChannelDeleteDialog } from '../NotificationChannelDeleteDialog'
import { makeChannel } from './fixtures'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn().mockResolvedValue(undefined),
  mutationFn: undefined as ((id: number) => Promise<void>) | undefined,
  onSuccess: undefined as (() => void) | undefined,
  onError: undefined as ((error: unknown) => void) | undefined,
  isPending: false,
  mutate: vi.fn(),
  reset: vi.fn(),
  onSettled: undefined as (() => void) | undefined,
  contentProps: {} as Record<string, unknown>,
  actionProps: {} as Record<string, unknown>,
  cancelProps: {} as Record<string, unknown>,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

mocks.mutate.mockImplementation((_id: number, options?: { onSettled?: () => void }) => {
  mocks.onSettled = options?.onSettled
})

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: {
    mutationFn: (id: number) => Promise<void>
    onSuccess: () => void
    onError: (error: unknown) => void
  }) => {
    mocks.mutationFn = options.mutationFn
    mocks.onSuccess = options.onSuccess
    mocks.onError = options.onError
    return { isPending: mocks.isPending, mutate: mocks.mutate, reset: mocks.reset }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  removeNotificationChannel: mocks.remove,
}))
vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))
vi.mock('@/components/ui/alert-dialog', () => {
  const passthrough =
    (tag: string, record?: Record<string, unknown>) =>
    ({ children, ...rest }: { children?: React.ReactNode } & Record<string, unknown>) => {
      if (record) Object.assign(record, rest)
      return <div data-stub={tag}>{children}</div>
    }
  return {
    AlertDialog: passthrough('alert-dialog'),
    AlertDialogContent: passthrough('content', mocks.contentProps),
    AlertDialogHeader: passthrough('header'),
    AlertDialogTitle: passthrough('title'),
    AlertDialogDescription: passthrough('description'),
    AlertDialogFooter: passthrough('footer'),
    AlertDialogCancel: passthrough('cancel', mocks.cancelProps),
    AlertDialogAction: passthrough('action', mocks.actionProps),
  }
})

const channel = makeChannel({ id: 3, name: '飞书群' })

const handlerOf = (record: Record<string, unknown>, name: string) => {
  const handler = record[name]
  if (typeof handler !== 'function') throw new Error(`组件桩缺少 ${name}`)
  return handler as (event: { preventDefault: () => void }) => void
}

const renderDialog = (
  onOpenChange = vi.fn(),
  channelProp: ReturnType<typeof makeChannel> = channel,
) =>
  renderToStaticMarkup(
    <NotificationChannelDeleteDialog open onOpenChange={onOpenChange} channel={channelProp} />,
  )

describe('NotificationChannelDeleteDialog', () => {
  afterEach(() => {
    mocks.isPending = false
    mocks.onSettled = undefined
    for (const record of [mocks.contentProps, mocks.actionProps, mocks.cancelProps]) {
      for (const key of Object.keys(record)) delete record[key]
    }
    mocks.invalidate.mockClear()
    mocks.remove.mockClear()
    mocks.mutate.mockClear()
    mocks.reset.mockClear()
    mocks.toastSuccess.mockClear()
    mocks.toastError.mockClear()
  })

  it('shows the confirm copy with the channel name', () => {
    const markup = renderDialog()

    expect(markup).toContain('删除渠道')
    expect(markup).toContain('确定删除 飞书群 吗？删除后该渠道将不再接收通知。')
    expect(markup).toContain('取消')
    expect(markup).toContain('删除')
  })

  it('renders no body when there is no target channel', () => {
    const markup = renderToStaticMarkup(
      <NotificationChannelDeleteDialog open onOpenChange={vi.fn()} channel={null} />,
    )

    expect(markup).not.toContain('删除渠道')
  })

  it('deletes the channel and invalidates the channel list after success', async () => {
    renderDialog()
    await mocks.mutationFn?.(42)

    expect(mocks.remove).toHaveBeenCalledWith(42)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: notificationChannelsQueryKey })
  })

  it('ignores a second activation while the request is in flight', () => {
    renderDialog()

    const first = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(first)
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(mocks.mutate).toHaveBeenCalledWith(channel.id, expect.anything())
    expect(first.preventDefault).toHaveBeenCalledTimes(1)
    handlerOf(mocks.actionProps, 'onClick')({ preventDefault: vi.fn() })
    expect(mocks.mutate).toHaveBeenCalledTimes(1)

    mocks.onSettled?.()
    handlerOf(mocks.actionProps, 'onClick')({ preventDefault: vi.fn() })
    expect(mocks.mutate).toHaveBeenCalledTimes(2)
  })

  it('marks both buttons aria-disabled without the disabled attribute while pending', () => {
    mocks.isPending = true
    renderDialog()

    expect(mocks.actionProps).not.toHaveProperty('disabled')
    expect(mocks.cancelProps).not.toHaveProperty('disabled')
    expect(mocks.actionProps['aria-disabled']).toBe(true)
    expect(mocks.cancelProps['aria-disabled']).toBe(true)

    const cancel = { preventDefault: vi.fn() }
    handlerOf(mocks.cancelProps, 'onClick')(cancel)
    expect(cancel.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('blocks Esc while the request is pending and lets it close when idle', () => {
    mocks.isPending = true
    renderDialog()
    const blocked = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(blocked)
    expect(blocked.preventDefault).toHaveBeenCalledTimes(1)

    mocks.isPending = false
    renderDialog()
    const allowed = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(allowed)
    expect(allowed.preventDefault).not.toHaveBeenCalled()
  })

  it('keeps the dialog open on failure and refreshes the list when the channel is gone', () => {
    const onOpenChange = vi.fn()
    renderDialog(onOpenChange)

    mocks.onError?.(new ApiError(500, 'internal_error'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()

    mocks.onError?.(new ApiError(404, 'channel_not_found'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: notificationChannelsQueryKey })
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('notifies and closes on success', () => {
    const onOpenChange = vi.fn()
    renderDialog(onOpenChange)

    mocks.onSuccess?.()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已删除渠道「飞书群」', { duration: 4000 })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('shows the new target copy directly when the channel prop changes', () => {
    const markup = renderDialog(vi.fn(), makeChannel({ id: 8, name: '钉钉群' }))

    expect(markup).toContain('确定删除 钉钉群 吗？')
    expect(markup).not.toContain('飞书群')
  })
})
