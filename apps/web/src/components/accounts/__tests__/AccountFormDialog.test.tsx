import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { accountTagsQueryKey, accountsQueryKey } from '@/api'
import type { AccountRow } from '@/api'
import { ApiError } from '@/api/client'
import { AccountFormDialog } from '../AccountFormDialog'
import { makeAccount } from './account-fixture'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  create: vi.fn().mockResolvedValue({ id: 1 }),
  update: vi.fn().mockResolvedValue({ id: 1 }),
  mutate: vi.fn(),
  isPending: false,
  networkMode: undefined as string | undefined,
  mutationFn: undefined as ((variables: unknown) => Promise<unknown>) | undefined,
  onSuccess: undefined as ((row: AccountRow, variables: unknown) => void) | undefined,
  onError: undefined as ((error: unknown, variables: unknown) => void) | undefined,
  queryOptions: undefined as { enabled?: boolean } | undefined,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  dialogProps: undefined as Record<string, unknown> | undefined,
  contentProps: undefined as Record<string, unknown> | undefined,
  tags: { tags: [{ name: 'work', count: 2 }] } as
    { tags: { name: string; count: number }[] } | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: {
    networkMode?: string
    mutationFn: (variables: unknown) => Promise<unknown>
    onSuccess: (row: AccountRow, variables: unknown) => void
    onError: (error: unknown, variables: unknown) => void
  }) => {
    mocks.networkMode = options.networkMode
    mocks.mutationFn = options.mutationFn
    mocks.onSuccess = options.onSuccess
    mocks.onError = options.onError
    return { isPending: mocks.isPending, mutate: mocks.mutate }
  },
  useQuery: (options: { enabled?: boolean }) => {
    mocks.queryOptions = options
    return { data: mocks.tags, isError: false, refetch: vi.fn() }
  },
}))
vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  createAccount: mocks.create,
  updateAccount: mocks.update,
}))

// Radix 的 Portal 在静态渲染下不渲染内容；用透传替身验证文案与结构，并记录根级与内容的 props。
vi.mock('@/components/ui/dialog', () => {
  const passthrough =
    (tag: string) =>
    ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
      if (tag === 'dialog') mocks.dialogProps = props
      if (tag === 'dialog-content') mocks.contentProps = props
      return <div data-stub={tag}>{children}</div>
    }
  return {
    Dialog: passthrough('dialog'),
    DialogContent: passthrough('dialog-content'),
    DialogHeader: passthrough('dialog-header'),
    DialogTitle: passthrough('dialog-title'),
    DialogDescription: passthrough('dialog-description'),
  }
})

const account = makeAccount({
  id: 5,
  email: 'dev@example.com',
  tags: ['work'],
  password_location: '1Password / 工作保险库',
  notes: '每天逛逛',
})

beforeEach(() => {
  mocks.invalidate.mockClear()
  mocks.create.mockClear()
  mocks.update.mockClear()
  mocks.mutate.mockClear()
  mocks.toastSuccess.mockClear()
  mocks.toastError.mockClear()
  mocks.isPending = false
  mocks.networkMode = undefined
  mocks.mutationFn = undefined
  mocks.onSuccess = undefined
  mocks.onError = undefined
  mocks.dialogProps = undefined
  mocks.contentProps = undefined
})

/**
 * 静态渲染不跑打开 effect，roundRef 停在初始值 0；
 * 回调级别的用例都以 round: 0 表示「当前轮」，round: 7 表示「上一轮的迟到响应」。
 */
const currentRound = 0
const staleRound = 7

describe('AccountFormDialog', () => {
  it('renders the create title, all fields with placeholders and the password-location hint', () => {
    const markup = renderToStaticMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('新建账号')
    expect(markup).toContain('例如 GitHub 工作号')
    expect(markup).toContain('网站上的用户名、邮箱或手机号')
    expect(markup).toContain('可与登录账号不同')
    expect(markup).toContain('例如 Bitwarden → 工作 / 网站登录')
    expect(markup).toContain('只记录密码在密码库中的存放位置，请勿填写真实密码。')
    expect(markup).toContain('可选，比如用途、注册方式或其他提醒')
    expect(markup).toContain('取消')
    expect(markup).toContain('新建</button>')
    expect(markup).not.toContain('aria-invalid="true"')
    // 无错误时错误文字的 id 与 aria-describedby 都不出现。
    expect(markup).not.toContain('aria-describedby="account-form-name-error"')
    expect(markup).not.toContain('account-form-name-error"')
  })

  it('renders the edit title and the save button when editing', () => {
    const markup = renderToStaticMarkup(
      <AccountFormDialog open onOpenChange={vi.fn()} account={account} />,
    )

    expect(markup).toContain('编辑账号')
    expect(markup).toContain('保存</button>')
    expect(markup).not.toContain('新建账号')
  })

  it('defaults the switch to enabled when creating', () => {
    // 静态渲染不跑 useEffect，编辑回填无法从标记断言；回填逻辑由 account-form 的
    // initialFormValues 测试覆盖，实际交互留给浏览器验收。
    const markup = renderToStaticMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('data-state="checked"')
    expect(markup).toContain('aria-label="启用该账号"')
  })

  it('requests account tag candidates only while the dialog is open', () => {
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)
    expect(mocks.queryOptions?.enabled).toBe(true)

    renderToStaticMarkup(<AccountFormDialog open={false} onOpenChange={vi.fn()} />)
    expect(mocks.queryOptions?.enabled).toBe(false)
  })

  it('sends only the create write, reading everything from the frozen variables', async () => {
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)
    expect(mocks.mutationFn).toBeDefined()
    await mocks.mutationFn?.({
      mode: 'create',
      input: {
        name: 'GitHub 工作号',
        identifier: '007Dev@Example.com',
        email: null,
        tags: ['work'],
        password_location: null,
        notes: null,
        is_active: true,
      },
      round: currentRound,
    })

    expect(mocks.create).toHaveBeenCalledWith({
      name: 'GitHub 工作号',
      identifier: '007Dev@Example.com',
      email: null,
      tags: ['work'],
      password_location: null,
      notes: null,
      is_active: true,
    })
    expect(mocks.update).not.toHaveBeenCalled()
    // 写请求后刷新移到 onSuccess：mutationFn 不等 GET 完成，刷新断网也不会把弹窗锁死。
    expect(mocks.invalidate).not.toHaveBeenCalled()
  })

  it('updates the account from the variables snapshot instead of the closure account', async () => {
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={account} />)
    await mocks.mutationFn?.({
      mode: 'edit',
      accountId: 42,
      input: { notes: '新备注' },
      round: currentRound,
    })

    // 渲染时的闭包里是 id 5，实际目标只看 variables 冻结的 42。
    expect(mocks.update).toHaveBeenCalledWith(42, { notes: '新备注' })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('always sends the mutation over the network instead of queueing it while offline', () => {
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(mocks.networkMode).toBe('always')
  })

  it('refreshes caches, notifies and closes the current round on create success', async () => {
    const onOpenChange = vi.fn()
    const created: AccountRow = {
      id: 9,
      name: null,
      identifier: '007-Dev',
      email: null,
      tags: [],
      site_ids: [],
      sites: [],
      password_location: null,
      notes: null,
      is_active: true,
      created_at: '2026-12-12T00:00:00.000Z',
      updated_at: '2026-12-12T00:00:00.000Z',
    }
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    mocks.onSuccess?.(created, { mode: 'create', input: {}, round: currentRound })

    // 无名称的新账号用登录账号作为提示名；列表与标签缓存并行刷新后立即关窗。
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已新建账号「007-Dev」', { duration: 4000 })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('ignores a late response from an earlier round without touching the new dialog', async () => {
    const onOpenChange = vi.fn()
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    // 迟到的成功只刷新缓存（写确实发生了），不关新弹窗、不弹上一轮的提示。
    mocks.onSuccess?.(
      { ...account, id: 9 },
      { mode: 'edit', accountId: 9, input: {}, round: staleRound },
    )
    expect(mocks.invalidate).toHaveBeenCalledTimes(2)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()

    // 迟到的失败既不触发 404 刷新，也不向新弹窗写错误。
    mocks.onError?.(new ApiError(404, 'not_found'), {
      mode: 'edit',
      accountId: 5,
      input: {},
      round: staleRound,
    })
    expect(mocks.invalidate).toHaveBeenCalledTimes(2)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('refreshes list and tag caches on a 404 while keeping the draft dialog open', async () => {
    const onOpenChange = vi.fn()
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={onOpenChange} account={account} />)

    mocks.onError?.(new ApiError(404, 'not_found'), {
      mode: 'edit',
      accountId: 5,
      input: {},
      round: currentRound,
    })

    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
    // 草稿保留：弹窗不关，用户可修改后原地重试。
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('skips the in-dialog failure message on 401 and leaves handling to session expiry', async () => {
    const onOpenChange = vi.fn()
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    mocks.onError?.(new ApiError(401, 'unauthorized'), {
      mode: 'create',
      input: {},
      round: currentRound,
    })

    // 会话过期由全局处理接管：不刷缓存、不关弹窗、不叠加业务失败提示。
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('routes user closes through the root guard when idle', () => {
    const onOpenChange = vi.fn()
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    // Dialog 根级收到的 onOpenChange 就是统一关闭入口（× / Esc / 遮罩 / 取消都汇到这里）。
    expect(typeof mocks.dialogProps?.onOpenChange).toBe('function')
    ;(mocks.dialogProps?.onOpenChange as (next: boolean) => void)(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('marks all close and save entries unavailable while submitting', () => {
    mocks.isPending = true
    const markup = renderToStaticMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    // 右上角 × 通过 closeDisabled 收到同样的视觉提示。
    expect(mocks.contentProps?.closeDisabled).toBe(true)
    // 取消与保存两处带 aria-disabled；不加原生 disabled 以免焦点甩到 body。
    // （替身不渲染 × 本体，它的提示已由上面的 closeDisabled 断言覆盖。）
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(2)
  })
})
