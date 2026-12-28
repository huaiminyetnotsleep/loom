import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { domainsQueryKey, domainSitesQueryKey, tagsQueryKey } from '@/api'
import { ApiError } from '@/api/client'
import type { SelectedDomain } from '../domain-selection'
import { DomainBatchDeleteDialog } from '../DomainBatchDeleteDialog'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  batchDeleteDomains: vi.fn().mockResolvedValue({ deletedCount: 0 }),
  /** useMutation 替身返回的 isPending；确认框用它决定是否拦截 Esc 与取消。 */
  isPending: false,
  mutationFn: undefined as
    ((items: SelectedDomain[]) => Promise<{ deletedCount: number }>) | undefined,
  onError: undefined as ((error: unknown) => void) | undefined,
  /** useMutation 替身返回的 mutate；记录每次调用收到的 per-call 结算回调。 */
  mutate: vi.fn(),
  /** 最近一次 mutate 调用收到的 onSettled；模拟请求结算（成功、失败共用）。 */
  onSettled: undefined as (() => void) | undefined,
  /** 各组件桩收到的 props；用来断言事件接线与不可操作标记。 */
  contentProps: {} as Record<string, unknown>,
  actionProps: {} as Record<string, unknown>,
  cancelProps: {} as Record<string, unknown>,
}))
// mutate 替身的实现放在工厂外，避免在 vi.hoisted 里引用尚未完成类型推断的 mocks。
mocks.mutate.mockImplementation(
  (_variables: SelectedDomain[], options?: { onSettled?: () => void }) => {
    mocks.onSettled = options?.onSettled
  },
)

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: {
    mutationFn: (items: SelectedDomain[]) => Promise<{ deletedCount: number }>
    onError: (error: unknown) => void
  }) => {
    mocks.mutationFn = options.mutationFn
    mocks.onError = options.onError
    return { isPending: mocks.isPending, mutate: mocks.mutate }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  batchDeleteDomains: mocks.batchDeleteDomains,
}))

// AlertDialog 的内容经 Portal 挂载，静态渲染输出为空；这里用透传桩替代，只验证
// 文案与列表的组合，并让 content/action/cancel 桩把收到的 props 记下来供断言使用。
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

const items: SelectedDomain[] = [
  { id: 1, name: 'alpha.example.com' },
  { id: 2, name: 'beta.example.com' },
]

/** 从组件桩记录的 props 里取指定事件处理器。 */
const handlerOf = (record: Record<string, unknown>, name: string) => {
  const handler = record[name]
  if (typeof handler !== 'function') throw new Error(`组件桩缺少 ${name}`)
  return handler as (event: { preventDefault: () => void }) => void
}

const renderDialog = () =>
  renderToStaticMarkup(
    <DomainBatchDeleteDialog open onOpenChange={vi.fn()} items={items} onAllDeleted={vi.fn()} />,
  )

describe('DomainBatchDeleteDialog', () => {
  afterEach(() => {
    mocks.isPending = false
    mocks.onSettled = undefined
    // 组件桩的 record 是闭包里捕获的同一对象，只能清空键，不能换新对象。
    for (const record of [mocks.contentProps, mocks.actionProps, mocks.cancelProps]) {
      for (const key of Object.keys(record)) delete record[key]
    }
    mocks.invalidate.mockClear()
    mocks.batchDeleteDomains.mockClear()
    mocks.mutate.mockClear()
  })

  it('shows the count in the title and lists the pending domains', () => {
    const markup = renderDialog()

    expect(markup).toContain('删除选中的 2 个域名？')
    expect(markup).toContain('将删除 2 个域名，删除后无法恢复。')
    expect(markup).toContain('alpha.example.com')
    expect(markup).toContain('beta.example.com')
    expect(markup).toContain('overflow-y-auto')
  })

  it('renders nothing when the target list is empty', () => {
    const markup = renderToStaticMarkup(
      <DomainBatchDeleteDialog open onOpenChange={vi.fn()} items={[]} onAllDeleted={vi.fn()} />,
    )

    expect(markup).not.toContain('删除选中的')
  })

  it('sends one batch request with the snapshots and invalidates the domain, tag and site caches', async () => {
    mocks.batchDeleteDomains.mockResolvedValue({ deletedCount: 2 })
    renderDialog()
    expect(mocks.mutationFn).toBeDefined()
    // 单次请求整批删除（不是并发 N 个单删），载荷携带 id 与名称快照。
    await expect(mocks.mutationFn?.(items)).resolves.toEqual({ deletedCount: 2 })
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(1)
    expect(mocks.batchDeleteDomains).toHaveBeenCalledWith(items)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: tagsQueryKey })
    // 被删域名的关联随之消失：「有域名的站点」下拉一并失效。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainSitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledTimes(3)
  })

  it('blocks submission and closes when the validity context changed after opening', () => {
    const onOpenChange = vi.fn()
    renderToStaticMarkup(
      <DomainBatchDeleteDialog
        open
        onOpenChange={onOpenChange}
        items={items}
        onAllDeleted={vi.fn()}
        openedContextKey="2026-12-31:ctx-a"
        currentContextKey="2027-01-01:ctx-b"
      />,
    )

    const click = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(click)
    expect(click.preventDefault).toHaveBeenCalledTimes(1)
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mocks.batchDeleteDomains).not.toHaveBeenCalled()
  })

  it('blocks submission when the context becomes unavailable or was never opened with a key', () => {
    for (const [openedContextKey, currentContextKey] of [
      ['2026-12-31:ctx-a', null],
      [null, '2026-12-31:ctx-a'],
      [null, null],
    ] as const) {
      const onOpenChange = vi.fn()
      renderToStaticMarkup(
        <DomainBatchDeleteDialog
          open
          onOpenChange={onOpenChange}
          items={items}
          onAllDeleted={vi.fn()}
          openedContextKey={openedContextKey}
          currentContextKey={currentContextKey}
        />,
      )
      handlerOf(mocks.actionProps, 'onClick')({ preventDefault: vi.fn() })
      expect(mocks.mutate).not.toHaveBeenCalled()
      expect(onOpenChange).toHaveBeenCalledWith(false)
      for (const record of [mocks.actionProps, mocks.contentProps, mocks.cancelProps]) {
        for (const key of Object.keys(record)) delete record[key]
      }
      onOpenChange.mockClear()
    }
  })

  it('allows submission when the opened and current context keys match', () => {
    renderToStaticMarkup(
      <DomainBatchDeleteDialog
        open
        onOpenChange={vi.fn()}
        items={items}
        onAllDeleted={vi.fn()}
        openedContextKey="2026-12-31:ctx-a"
        currentContextKey="2026-12-31:ctx-a"
      />,
    )
    handlerOf(mocks.actionProps, 'onClick')({ preventDefault: vi.fn() })
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
  })

  it('notifies once that the current round submitted and does not notify again for retries', () => {
    const onSubmitted = vi.fn()
    renderToStaticMarkup(
      <DomainBatchDeleteDialog
        open
        onOpenChange={vi.fn()}
        items={items}
        onAllDeleted={vi.fn()}
        openedContextKey="2026-12-31:ctx-a"
        currentContextKey="2026-12-31:ctx-a"
        onSubmitted={onSubmitted}
      />,
    )
    const click = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(click)
    expect(onSubmitted).toHaveBeenCalledTimes(1)
    expect(mocks.mutate).toHaveBeenCalledTimes(1)

    mocks.onSettled?.()
    handlerOf(mocks.actionProps, 'onClick')({ preventDefault: vi.fn() })
    expect(mocks.mutate).toHaveBeenCalledTimes(2)
    expect(onSubmitted).toHaveBeenCalledTimes(1)
  })

  it('ignores a second activation in the same task while the request is in flight', () => {
    // 回归：连点「删除」时第二次 click 赶在 isPending 重渲染之前到达，只有同步
    // 锁拦得住。mutationFn 替身不接线到这里（mutate 是桩），本用例只看 mutate
    // 的调用次数，与上一条用例（mutationFn → batchDeleteDomains）合起来覆盖总请求数。
    renderDialog()

    const first = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(first)
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(mocks.onSettled).toBeTypeOf('function')
    expect(first.preventDefault).toHaveBeenCalledTimes(1)
    // 请求仍在进行（未结算）：第二次激活被拦下，不重复发请求，但 preventDefault
    // 仍执行——被拦下的激活同样不允许触发 Radix 的「点击即关闭」。
    const second = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(second)
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(second.preventDefault).toHaveBeenCalledTimes(1)
    // 结算（成功、失败共用 per-call onSettled）释放锁，之后可以重试。
    mocks.onSettled?.()
    handlerOf(mocks.actionProps, 'onClick')({ preventDefault: vi.fn() })
    expect(mocks.mutate).toHaveBeenCalledTimes(2)
  })

  it('marks both buttons aria-disabled without the disabled attribute while pending', () => {
    // 与 SiteBatchDeleteDialog、SiteActiveSwitch 同一约定：进行中用 aria-disabled +
    // 拦截，不用 disabled（会把焦点甩到 body，进行中焦点必须留在确认框内）。
    mocks.isPending = true
    renderDialog()

    expect(mocks.actionProps).not.toHaveProperty('disabled')
    expect(mocks.cancelProps).not.toHaveProperty('disabled')
    expect(mocks.actionProps['aria-disabled']).toBe(true)
    expect(mocks.cancelProps['aria-disabled']).toBe(true)
    // 进行中点「取消」：preventDefault 拦下 Radix Cancel 内置的关闭（与 Esc 拦截
    // 同一原因），焦点不掉出确认框。
    const cancel = { preventDefault: vi.fn() }
    handlerOf(mocks.cancelProps, 'onClick')(cancel)
    expect(cancel.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('leaves both buttons operable and lets Cancel close when idle', () => {
    renderDialog()

    // disabled 属性必须彻底不存在；aria-disabled 空闲时为 undefined（JSX 里
    // 属性键仍在，取值判断）。
    expect(mocks.actionProps).not.toHaveProperty('disabled')
    expect(mocks.cancelProps).not.toHaveProperty('disabled')
    expect(mocks.actionProps['aria-disabled']).toBeUndefined()
    expect(mocks.cancelProps['aria-disabled']).toBeUndefined()
    // 空闲时取消不拦截：Radix Cancel 的内置关闭照常生效。
    const cancel = { preventDefault: vi.fn() }
    handlerOf(mocks.cancelProps, 'onClick')(cancel)
    expect(cancel.preventDefault).not.toHaveBeenCalled()
  })

  it('blocks Esc while the request is pending and never relies on an ignored outside handler', () => {
    // 请求中 Esc 被拦下（迟到的响应不能落到下一次打开的确认框上）。
    mocks.isPending = true
    renderDialog()

    const escape = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(escape)
    expect(escape.preventDefault).toHaveBeenCalledTimes(1)
    // 点遮罩由 Radix 的 AlertDialogContent 硬编码 preventDefault 处理
    // （onPointerDownOutside/onInteractOutside 任何时刻都关不掉本框，进行中同样
    // 关不掉）；确认框不传会被硬编码处理器覆盖、静默无效的同名 prop。
    expect(mocks.contentProps).not.toHaveProperty('onPointerDownOutside')
    expect(mocks.contentProps).not.toHaveProperty('onInteractOutside')
  })

  it('lets Esc close the dialog when no request is pending', () => {
    renderDialog()

    const escape = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(escape)
    expect(escape.preventDefault).not.toHaveBeenCalled()
  })

  it('invalidates the domains cache on a snapshot conflict so the list shows current data', () => {
    // 冲突 = 整批未删但界面数据已过期：只失效 domains 前缀（含全部分页参数），
    // 删除没有发生，标签计数不受影响，不连带刷新。
    renderDialog()

    mocks.onError?.(new ApiError(409, 'batch_conflict'))
    expect(mocks.invalidate).toHaveBeenCalledTimes(1)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
  })

  it('invalidates the site cache when the batch target is already gone (404)', () => {
    // 404 = 目标已被别处删除，其关联随之消失：「有域名的站点」需要重取；
    // 删除没有发生，域名列表与标签的缓存不动。
    renderDialog()

    mocks.onError?.(new ApiError(404, 'not_found'))
    expect(mocks.invalidate).toHaveBeenCalledTimes(1)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainSitesQueryKey })
  })

  it('does not invalidate caches for failures other than a conflict or 404', () => {
    renderDialog()

    mocks.onError?.(new ApiError(400, 'invalid_input'))
    mocks.onError?.(new ApiError(500, 'request_failed'))
    mocks.onError?.(new TypeError('fetch failed'))
    expect(mocks.invalidate).not.toHaveBeenCalled()
  })
})
