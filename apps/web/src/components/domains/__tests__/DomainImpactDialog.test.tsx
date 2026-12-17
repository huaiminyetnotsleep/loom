import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { DomainImpactEntry } from '../domain-account-impact'
import { DomainImpactDialog } from '../DomainImpactDialog'

const mocks = vi.hoisted(() => ({
  rootProps: {} as Record<string, unknown>,
  contentProps: {} as Record<string, unknown>,
  actionProps: {} as Record<string, unknown>,
  cancelProps: {} as Record<string, unknown>,
  // 没有 DOM 环境时，用最小钩子替身把同一个组件实例的 useRef / useEffect 状态保留在多次
  // 静态渲染之间：ref 按调用序号复用，effect 只在依赖变化时排进队列，由测试手动冲刷。
  // 这样可以在不重新挂载组件的情况下复现跨轮次的陈旧闭包。
  hooks: {
    index: 0,
    refs: new Map<number, { current: unknown }>(),
    effects: new Map<number, { deps: unknown[] | undefined; cleanup: (() => void) | undefined }>(),
    pendingEffects: [] as (() => void)[],
  },
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useRef: <T,>(initial: T) => {
      const index = mocks.hooks.index++
      let ref = mocks.hooks.refs.get(index)
      if (!ref) {
        ref = { current: initial }
        mocks.hooks.refs.set(index, ref)
      }
      return ref as { current: T }
    },
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      const index = mocks.hooks.index++
      const previous = mocks.hooks.effects.get(index)
      const changed =
        !previous ||
        deps === undefined ||
        previous.deps === undefined ||
        deps.length !== previous.deps.length ||
        deps.some((dep, i) => !Object.is(dep, previous.deps?.[i]))
      if (!changed) return
      const slot = { deps: deps ? [...deps] : undefined, cleanup: previous?.cleanup }
      mocks.hooks.effects.set(index, slot)
      mocks.hooks.pendingEffects.push(() => {
        slot.cleanup?.()
        const cleanup = effect()
        slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
      })
    },
  }
})

vi.mock('@/components/ui/alert-dialog', () => {
  const passthrough =
    (tag: string, record?: Record<string, unknown>) =>
    ({ children, ...rest }: { children?: ReactNode } & Record<string, unknown>) => {
      if (record) Object.assign(record, rest)
      return <div data-stub={tag}>{children}</div>
    }
  return {
    AlertDialog: passthrough('alert-dialog', mocks.rootProps),
    AlertDialogContent: passthrough('content', mocks.contentProps),
    AlertDialogHeader: passthrough('header'),
    AlertDialogTitle: passthrough('title'),
    AlertDialogDescription: passthrough('description'),
    AlertDialogFooter: passthrough('footer'),
    AlertDialogAction: passthrough('action', mocks.actionProps),
    AlertDialogCancel: passthrough('cancel', mocks.cancelProps),
  }
})

const impacts: DomainImpactEntry[] = [
  {
    domainId: 10,
    domainName: 'a-very-long-subdomain-name-that-must-wrap-in-a-narrow-dialog.example.com',
    registrarAccount: { id: 1, name: '工作号', identifier: 'work@example.com' },
    dnsAccount: { id: 2, name: null, identifier: 'personal@example.com' },
  },
  {
    domainId: 11,
    domainName: 'beta.example.com',
    registrarAccount: null,
    dnsAccount: { id: 3, name: 'dns@example.com', identifier: 'dns@example.com' },
  },
]

const flushEffects = () => {
  for (const run of mocks.hooks.pendingEffects.splice(0)) run()
}

/** 渲染一次；同一测试里连续调用会复用钩子状态，模拟同一挂载实例的重渲染。 */
const renderDialog = (props: Partial<Parameters<typeof DomainImpactDialog>[0]> = {}) => {
  mocks.hooks.index = 0
  const markup = renderToStaticMarkup(
    <DomainImpactDialog
      open
      impacts={impacts}
      pending={false}
      onOpenChange={vi.fn()}
      onConfirm={vi.fn()}
      {...props}
    />,
  )
  flushEffects()
  return markup
}

const handlerOf = (record: Record<string, unknown>, name: string) => {
  const handler = record[name]
  if (typeof handler !== 'function') throw new Error(`组件桩缺少 ${name}`)
  return handler as (event: { preventDefault: () => void }) => void
}

afterEach(() => {
  // 清掉钩子替身里的实例状态，保证下一个用例是全新挂载。
  mocks.hooks.index = 0
  mocks.hooks.refs.clear()
  for (const slot of mocks.hooks.effects.values()) slot.cleanup?.()
  mocks.hooks.effects.clear()
  mocks.hooks.pendingEffects.length = 0
  for (const record of [
    mocks.rootProps,
    mocks.contentProps,
    mocks.actionProps,
    mocks.cancelProps,
  ]) {
    for (const key of Object.keys(record)) delete record[key]
  }
})

describe('DomainImpactDialog', () => {
  it('explains that only account links are cleared and lists each affected domain once with its groups', () => {
    const markup = renderDialog()

    expect(markup).toContain('只清空')
    expect(markup).toContain('注册商账号或 DNS 账号')
    expect(markup).toContain('不会删除域名')
    expect(markup).toContain('也不会删除站点')
    // 同一域名的两组合并在同一条目里：域名只出现一次，两个账号都列出来。
    expect(markup.split(impacts[0].domainName)).toHaveLength(2)
    expect(markup).toContain('注册商账号：工作号（work@example.com）')
    expect(markup).toContain('DNS 账号：personal@example.com')
    // 名称与登录账号相同的账号只显示一次，不重复写两遍。
    expect(markup).toContain('DNS 账号：dns@example.com')
    expect(markup).not.toContain(
      '注册商账号：工作号（work@example.com）；DNS 账号：dns@example.com',
    )
    // 长域名可换行、列表可滚动。
    expect(markup).toContain('break-all')
    expect(markup).toContain('overflow-y-auto')
    expect(markup).toContain('取消')
    expect(markup).toContain('继续保存')
  })

  it('renders nothing meaningful when there are no impacts', () => {
    const markup = renderDialog({ impacts: [] })

    expect(markup).not.toContain('继续保存')
    expect(markup).not.toContain('不会删除域名')
  })

  it('prevents double confirmation and writes once per click sequence', () => {
    const onConfirm = vi.fn()
    renderDialog({ onConfirm })

    const first = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(first)
    expect(first.preventDefault).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)

    const second = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(second)
    expect(second.preventDefault).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('uses aria-disabled and intercepts confirm, cancel, Esc and root closes while writing', () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    const markup = renderDialog({ pending: true, onConfirm, onOpenChange })

    expect(mocks.actionProps).not.toHaveProperty('disabled')
    expect(mocks.cancelProps).not.toHaveProperty('disabled')
    expect(mocks.actionProps['aria-disabled']).toBe(true)
    expect(mocks.cancelProps['aria-disabled']).toBe(true)
    expect(markup).toContain('保存中…')

    const pendingConfirm = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(pendingConfirm)
    expect(pendingConfirm.preventDefault).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()

    const cancel = { preventDefault: vi.fn() }
    handlerOf(mocks.cancelProps, 'onClick')(cancel)
    expect(cancel.preventDefault).toHaveBeenCalledTimes(1)

    const escape = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(escape)
    expect(escape.preventDefault).toHaveBeenCalledTimes(1)

    const root = mocks.rootProps.onOpenChange as (next: boolean) => void
    root(false)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('lets cancel, Esc and root closes close only the confirmation when idle', () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    renderDialog({ onConfirm, onOpenChange })

    expect(mocks.actionProps['aria-disabled']).toBeUndefined()
    expect(mocks.cancelProps['aria-disabled']).toBeUndefined()
    expect(mocks.actionProps).not.toHaveProperty('disabled')
    expect(mocks.cancelProps).not.toHaveProperty('disabled')

    const cancel = { preventDefault: vi.fn() }
    handlerOf(mocks.cancelProps, 'onClick')(cancel)
    expect(cancel.preventDefault).not.toHaveBeenCalled()

    const escape = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(escape)
    expect(escape.preventDefault).not.toHaveBeenCalled()

    const root = mocks.rootProps.onOpenChange as (next: boolean) => void
    root(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('forwards onCloseAutoFocus so focus can return to the original control', () => {
    const onCloseAutoFocus = vi.fn()
    renderDialog({ onCloseAutoFocus })

    const preventDefault = vi.fn()
    ;(mocks.contentProps.onCloseAutoFocus as (event: { preventDefault: () => void }) => void)({
      preventDefault,
    })
    expect(preventDefault).toHaveBeenCalledTimes(1)
  })

  it('still blocks double confirm and cancel/Esc/root closes between confirm click and pending prop update', () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    renderDialog({ onConfirm, onOpenChange })

    const first = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(first)
    expect(first.preventDefault).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)

    // 保存请求尚未通过 pending 重渲染反馈回来：第二次确认、取消、Esc 与根级关闭都仍被拦下。
    const second = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(second)
    expect(second.preventDefault).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)

    const cancel = { preventDefault: vi.fn() }
    handlerOf(mocks.cancelProps, 'onClick')(cancel)
    expect(cancel.preventDefault).toHaveBeenCalledTimes(1)

    const escape = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(escape)
    expect(escape.preventDefault).toHaveBeenCalledTimes(1)

    const root = mocks.rootProps.onOpenChange as (next: boolean) => void
    root(false)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('lets cancel and root close exit a reopened confirmation round on the same mounted instance', () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()

    // 第一轮：确认 → pending → 成功/失败后关闭。
    renderDialog({ onConfirm, onOpenChange })
    const first = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(first)
    expect(first.preventDefault).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    renderDialog({ pending: true, onConfirm, onOpenChange })
    renderDialog({ open: false, pending: false, onConfirm, onOpenChange })

    // 同一实例重新打开同一 impacts（不额外重渲染）：上一轮的点击防重不能锁住本轮的取消。
    renderDialog({ open: true, pending: false, onConfirm, onOpenChange })

    const cancel = { preventDefault: vi.fn() }
    handlerOf(mocks.cancelProps, 'onClick')(cancel)
    expect(cancel.preventDefault).not.toHaveBeenCalled()

    const root = mocks.rootProps.onOpenChange as (next: boolean) => void
    root(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onConfirm).toHaveBeenCalledTimes(1)

    // 取消/关闭不写入；重新打开后仍可再次确认且只写一次。
    renderDialog({ open: true, pending: false, onConfirm, onOpenChange })
    const again = { preventDefault: vi.fn() }
    handlerOf(mocks.actionProps, 'onClick')(again)
    expect(again.preventDefault).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(2)
    handlerOf(mocks.actionProps, 'onClick')({ preventDefault: vi.fn() })
    expect(onConfirm).toHaveBeenCalledTimes(2)
  })

  it('lets Esc exit a reopened confirmation round on the same mounted instance', () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()

    renderDialog({ onConfirm, onOpenChange })
    handlerOf(mocks.actionProps, 'onClick')({ preventDefault: vi.fn() })
    renderDialog({ pending: true, onConfirm, onOpenChange })
    // 失败后关闭确认框（外层弹窗保留），再重新触发同一条确认。
    renderDialog({ open: false, pending: false, onConfirm, onOpenChange })
    renderDialog({ open: true, pending: false, onConfirm, onOpenChange })

    const escape = { preventDefault: vi.fn() }
    handlerOf(mocks.contentProps, 'onEscapeKeyDown')(escape)
    expect(escape.preventDefault).not.toHaveBeenCalled()

    const root = mocks.rootProps.onOpenChange as (next: boolean) => void
    root(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
