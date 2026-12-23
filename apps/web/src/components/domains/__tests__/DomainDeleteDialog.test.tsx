import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DomainRow } from '@/api'
import { domainsQueryKey, domainSitesQueryKey, tagsQueryKey } from '@/api'
import { ApiError } from '@/api/client'
import { DomainDeleteDialog } from '../DomainDeleteDialog'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn().mockResolvedValue(undefined),
  mutationFn: undefined as ((id: number) => Promise<void>) | undefined,
  onSuccess: undefined as (() => void) | undefined,
  onError: undefined as ((error: unknown) => void) | undefined,
  /** useMutation 替身返回的 isPending；确认框用它决定是否拦截 Esc 与取消。 */
  isPending: false,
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
    return { isPending: mocks.isPending, mutate: mocks.mutate }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  removeDomain: mocks.remove,
}))

// AlertDialog 的内容经 Portal 挂载，静态渲染输出为空；这里用透传替身验证文案与
// 属性，并让 content/action/cancel 桩把收到的 props 记下来供断言使用。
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

const domain: DomainRow = {
  id: 42,
  name: 'alpha.example.com',
  expires_on: '2030-01-01',
  notes: null,
  tags: [],
  registered_on: null,
  registrar_site_id: null,
  registrar_account_id: null,
  dns_site_id: null,
  dns_account_id: null,
  is_free: false,
  purchase_amount: null,
  purchase_currency: null,
  renewal_amount: null,
  renewal_currency: null,
  registrar_site: null,
  registrar_account: null,
  dns_site: null,
  dns_account: null,
  status: 'active',
}

/** 从组件桩记录的 props 里取指定事件处理器。 */
const handlerOf = (record: Record<string, unknown>, name: string) => {
  const handler = record[name]
  if (typeof handler !== 'function') throw new Error(`组件桩缺少 ${name}`)
  return handler as (event: { preventDefault: () => void }) => void
}

const renderDialog = (onOpenChange = vi.fn(), onDeleted?: (id: number) => void) =>
  renderToStaticMarkup(
    <DomainDeleteDialog open onOpenChange={onOpenChange} domain={domain} onDeleted={onDeleted} />,
  )

describe('DomainDeleteDialog', () => {
  afterEach(() => {
    mocks.isPending = false
    mocks.onSettled = undefined
    // 组件桩的 record 是闭包里捕获的同一对象，只能清空键，不能换新对象。
    for (const record of [mocks.contentProps, mocks.actionProps, mocks.cancelProps]) {
      for (const key of Object.keys(record)) delete record[key]
    }
    mocks.invalidate.mockClear()
    mocks.remove.mockClear()
    mocks.mutate.mockClear()
  })

  it('invalidates the tag, domain and domain-sites queries after a successful delete', async () => {
    renderDialog()
    expect(mocks.mutationFn).toBeDefined()
    await mocks.mutationFn?.(42)
    expect(mocks.remove).toHaveBeenCalledWith(42)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: tagsQueryKey })
    // 被删域名的关联随之消失：「有域名的站点」下拉一并失效。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainSitesQueryKey })
  })

  it('ignores a second activation in the same task while the request is in flight', () => {
    // 回归：连点「删除」时第二次 click 赶在 isPending 重渲染之前到达，只有同步
    // 锁拦得住。mutationFn 替身不接线到这里（mutate 是桩），本用例只看 mutate
    // 的调用次数，与上一条用例（mutationFn → removeDomain）合起来覆盖总请求数。
    renderDialog()

    const first = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(first)
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(mocks.mutate).toHaveBeenCalledWith(domain.id, expect.anything())
    expect(mocks.onSettled).toBeTypeOf('function')
    // preventDefault 每次激活都执行：拦下 Radix 的「点击即关闭」，关闭时机由
    // onSuccess 接管。
    expect(first.preventDefault).toHaveBeenCalledTimes(1)
    // 请求仍在进行（未结算）：第二次激活被拦下，不重复发请求。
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
    // 与 SiteDeleteDialog、SiteBatchDeleteDialog 同一约定：进行中用 aria-disabled +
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
    const onOpenChange = vi.fn()
    renderDialog(onOpenChange)

    const escape = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(escape)
    expect(escape.preventDefault).toHaveBeenCalledTimes(1)
    // 点遮罩由 Radix 的 AlertDialogContent 硬编码 preventDefault 处理
    // （onPointerDownOutside/onInteractOutside 任何时刻都关不掉本框，进行中同样
    // 关不掉）；确认框不传会被硬编码处理器覆盖、静默无效的同名 prop。
    expect(mocks.contentProps).not.toHaveProperty('onPointerDownOutside')
    expect(mocks.contentProps).not.toHaveProperty('onInteractOutside')
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('lets Esc close the dialog when no request is pending', () => {
    renderDialog()

    const escape = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(escape)
    expect(escape.preventDefault).not.toHaveBeenCalled()
  })

  it('keeps the dialog open on failure and only refreshes the site cache on 404', () => {
    // 失败留在框内：onError 只记录原因，不关框、不刷新域名列表缓存，可直接重试。
    // 例外是 404（目标已被别处删除，其关联随之消失）：只失效「有域名的站点」。
    const onOpenChange = vi.fn()
    renderDialog(onOpenChange)

    mocks.onError?.(new ApiError(404, 'not_found'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledTimes(1)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainSitesQueryKey })

    mocks.invalidate.mockClear()
    mocks.onError?.(new ApiError(500, 'request_failed'))
    mocks.onError?.(new TypeError('fetch failed'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()
  })
})
