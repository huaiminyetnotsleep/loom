import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountEmailsQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  accountsQueryKey,
  sitesQueryKey,
} from '@/api'
import { ApiError } from '@/api/client'
import { AccountDeleteDialog, accountDeleteSummary } from '../AccountDeleteDialog'
import { makeAccount } from './account-fixture'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn().mockResolvedValue(undefined),
  mutate: vi.fn(),
  isPending: false,
  dialogProps: {} as Record<string, Record<string, unknown>>,
  mutation: {} as {
    mutationFn?: (id: number) => Promise<void>
    onError?: (error: unknown) => void
    onSettled?: () => void
  },
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: {
    mutationFn: (id: number) => Promise<void>
    onError: (error: unknown) => void
    onSettled: () => void
  }) => {
    mocks.mutation = options
    return { isPending: mocks.isPending, mutate: mocks.mutate }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  removeAccount: mocks.remove,
}))

// AlertDialog 的内容经 Portal 挂载，静态渲染输出为空；这里用透传替身验证文案与属性。
vi.mock('@/components/ui/alert-dialog', () => {
  const passthrough =
    (tag: string) =>
    ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) => {
      mocks.dialogProps[tag] = props
      return <div data-stub={tag}>{children}</div>
    }
  return {
    AlertDialog: passthrough('alert-dialog'),
    AlertDialogContent: passthrough('content'),
    AlertDialogHeader: passthrough('header'),
    AlertDialogTitle: passthrough('title'),
    AlertDialogDescription: passthrough('description'),
    AlertDialogFooter: passthrough('footer'),
    AlertDialogCancel: passthrough('cancel'),
    AlertDialogAction: passthrough('action'),
  }
})

const account = makeAccount()

beforeEach(() => {
  mocks.invalidate.mockClear()
  mocks.remove.mockClear()
  mocks.mutate.mockClear()
  mocks.isPending = false
  mocks.dialogProps = {}
})

describe('accountDeleteSummary', () => {
  it('names both the display name and the login account when they differ', () => {
    expect(accountDeleteSummary(account)).toBe('「GitHub 工作号」（登录账号 007-Dev@example.com）')
  })

  it('does not repeat the identifier when the name is missing or identical', () => {
    expect(accountDeleteSummary({ ...account, name: null })).toBe('「007-Dev@example.com」')
    expect(accountDeleteSummary({ ...account, name: account.identifier })).toBe(
      '「007-Dev@example.com」',
    )
  })
})

describe('AccountDeleteDialog', () => {
  it('shows the confirm copy with both names and states the record is only removed here', () => {
    const markup = renderToStaticMarkup(
      <AccountDeleteDialog open onOpenChange={vi.fn()} account={account} />,
    )

    expect(markup).toContain('删除账号')
    expect(markup).toContain(
      '确定删除 「GitHub 工作号」（登录账号 007-Dev@example.com） 吗？删除后无法恢复',
    )
    expect(markup).toContain('只删除 Loom')
    expect(markup).toContain('不会影响网站上的真实账号')
    expect(markup).toContain('取消')
    expect(markup).toContain('删除')
  })

  it('mentions the login account only once when there is no display name', () => {
    const markup = renderToStaticMarkup(
      <AccountDeleteDialog open onOpenChange={vi.fn()} account={{ ...account, name: null }} />,
    )

    expect(markup).toContain('确定删除 「007-Dev@example.com」 吗？')
    expect(markup.match(/007-Dev@example\.com/g)).toHaveLength(1)
  })

  it('renders no body when there is no target account', () => {
    const markup = renderToStaticMarkup(
      <AccountDeleteDialog open onOpenChange={vi.fn()} account={null} />,
    )

    expect(markup).not.toContain('删除账号')
  })

  it('scrolls within a height cap and wraps a 254-character identifier without overflow', () => {
    const longIdentifier = `${'a'.repeat(250)}@example.com`
    const markup = renderToStaticMarkup(
      <AccountDeleteDialog
        open
        onOpenChange={vi.fn()}
        account={makeAccount({ name: null, identifier: longIdentifier })}
      />,
    )

    // 限高滚动 + 断词：320px 窄屏下长账号撑不破容器，按钮行始终可达。
    const contentClassName = mocks.dialogProps.content?.className as string | undefined
    const descriptionClassName = mocks.dialogProps.description?.className as string | undefined
    expect(contentClassName).toContain('max-h-[calc(100dvh-2rem)]')
    expect(contentClassName).toContain('overflow-y-auto')
    expect(descriptionClassName).toContain('min-w-0 wrap-anywhere')
    // 确认文案里带完整的超长登录账号。
    expect(markup).toContain(longIdentifier)
  })

  it('removes the record and refreshes the list, tag, site and email candidates', async () => {
    mocks.invalidate.mockClear()
    mocks.remove.mockClear()
    renderToStaticMarkup(<AccountDeleteDialog open onOpenChange={vi.fn()} account={account} />)
    expect(mocks.mutation.mutationFn).toBeDefined()

    await mocks.mutation.mutationFn?.(42)
    expect(mocks.remove).toHaveBeenCalledWith(42)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
    // 删掉某站点的唯一账号后，「全部站点」下拉不能再显示它：站点候选一并失效。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    // 删掉某邮箱的最后一个账号后，「邮箱」下拉也不再显示它：邮箱候选一并失效。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountEmailsQueryKey })
  })

  it('marks site list caches stale when deleting an account that had site associations', async () => {
    const linked = makeAccount({ site_ids: [3, 7] })
    renderToStaticMarkup(<AccountDeleteDialog open onOpenChange={vi.fn()} account={linked} />)

    await mocks.mutation.mutationFn?.(linked.id)

    // 删除带站点的账号：相关站点的账号数变了。refetchType 'none' 只标记 sites 前缀
    // 过期，账号页没有活跃订阅，这里不会为重取列表增加关窗等待。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey, refetchType: 'none' })
  })

  it('leaves site list caches alone when the deleted account had no associations', async () => {
    renderToStaticMarkup(<AccountDeleteDialog open onOpenChange={vi.fn()} account={account} />)

    await mocks.mutation.mutationFn?.(account.id)

    // 删除不带站点的账号：各站点的账号数都不变，不重取站点列表。
    expect(mocks.invalidate).not.toHaveBeenCalledWith({
      queryKey: sitesQueryKey,
      refetchType: 'none',
    })
  })

  it('refreshes the list, tag, site and email candidates when the target was already deleted elsewhere', async () => {
    mocks.invalidate.mockClear()
    renderToStaticMarkup(<AccountDeleteDialog open onOpenChange={vi.fn()} account={account} />)

    mocks.mutation.onError?.(new ApiError(404, 'not_found'))
    // 被外部删除的唯一标签也要从候选里消失，站点与邮箱候选同理，缓存都要刷新；
    // 该账号的站点关联随之消失，站点列表账号数也一并标记过期。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountEmailsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey, refetchType: 'none' })
  })

  it('leaves the state untouched for retryable errors', () => {
    mocks.invalidate.mockClear()
    renderToStaticMarkup(<AccountDeleteDialog open onOpenChange={vi.fn()} account={account} />)

    mocks.mutation.onError?.(new ApiError(400, 'invalid_id'))
    expect(mocks.invalidate).not.toHaveBeenCalled()
  })

  it('skips the failure message on 401 and leaves handling to session expiry', () => {
    const onOpenChange = vi.fn()
    renderToStaticMarkup(<AccountDeleteDialog open onOpenChange={onOpenChange} account={account} />)

    // 会话过期由全局处理接管：不动缓存、不关弹窗，框内也不再叠加业务失败提示。
    mocks.mutation.onError?.(new ApiError(401, 'unauthorized'))

    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe('AccountDeleteDialog pending behavior', () => {
  const fakeEvent = () => ({ preventDefault: vi.fn() })

  type Handler = (event: { preventDefault: () => void }) => void

  function renderDialog() {
    renderToStaticMarkup(<AccountDeleteDialog open onOpenChange={vi.fn()} account={account} />)
    return {
      action: mocks.dialogProps.action ?? {},
      cancel: mocks.dialogProps.cancel ?? {},
      content: mocks.dialogProps.content ?? {},
    }
  }

  it('keeps the buttons focusable with aria-disabled and blocks every close path while pending', () => {
    mocks.isPending = true
    const { action, cancel, content } = renderDialog()

    // 不用原生 disabled，否则焦点会从按钮掉到 body。
    expect(action.disabled).toBeUndefined()
    expect(cancel.disabled).toBeUndefined()
    expect(action['aria-disabled']).toBe(true)
    expect(cancel['aria-disabled']).toBe(true)

    const cancelEvent = fakeEvent()
    ;(cancel.onClick as Handler)(cancelEvent)
    expect(cancelEvent.preventDefault).toHaveBeenCalled()

    const actionEvent = fakeEvent()
    ;(action.onClick as Handler)(actionEvent)
    expect(actionEvent.preventDefault).toHaveBeenCalled()
    expect(mocks.mutate).not.toHaveBeenCalled()

    const escapeEvent = fakeEvent()
    ;(content.onEscapeKeyDown as Handler)(escapeEvent)
    expect(escapeEvent.preventDefault).toHaveBeenCalled()

    // 遮罩点击由 AlertDialog 原语固定阻止，不经过本组件；这里确认没有额外处理。
    expect(content.onInteractOutside).toBeUndefined()
  })

  it('sends only one delete for a rapid double click', () => {
    mocks.isPending = false
    const { action } = renderDialog()
    const first = fakeEvent()

    ;(action.onClick as Handler)(first)
    ;(action.onClick as Handler)(first)

    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(mocks.mutate).toHaveBeenCalledWith(account.id)
    expect(first.preventDefault).toHaveBeenCalled()
  })

  it('allows a retry after a failed request settles', () => {
    mocks.isPending = false
    const { action } = renderDialog()

    ;(action.onClick as Handler)(fakeEvent())
    mocks.mutation.onError?.(new ApiError(500, 'request_failed'))
    ;(action.onClick as Handler)(fakeEvent())

    expect(mocks.mutate).toHaveBeenCalledTimes(2)
  })
})
