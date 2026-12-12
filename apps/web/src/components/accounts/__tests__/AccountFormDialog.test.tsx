import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { accountTagsQueryKey, accountsQueryKey } from '@/api'
import type { AccountRow } from '@/api'
import { AccountFormDialog } from '../AccountFormDialog'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  create: vi.fn().mockResolvedValue({ id: 1 }),
  update: vi.fn().mockResolvedValue({ id: 1 }),
  mutationFn: undefined as ((values: unknown) => Promise<unknown>) | undefined,
  onSuccess: undefined as ((row: AccountRow) => void) | undefined,
  queryOptions: undefined as { enabled?: boolean } | undefined,
  toastSuccess: vi.fn(),
  tags: { tags: [{ name: 'work', count: 2 }] } as
    { tags: { name: string; count: number }[] } | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: {
    mutationFn: (values: unknown) => Promise<unknown>
    onSuccess: (row: AccountRow) => void
  }) => {
    mocks.mutationFn = options.mutationFn
    mocks.onSuccess = options.onSuccess
    return { isPending: false, mutate: vi.fn() }
  },
  useQuery: (options: { enabled?: boolean }) => {
    mocks.queryOptions = options
    return { data: mocks.tags, isError: false, refetch: vi.fn() }
  },
}))
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: vi.fn() } }))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  createAccount: mocks.create,
  updateAccount: mocks.update,
}))

// Radix 的 Portal 在静态渲染下不渲染内容；用透传替身验证文案与结构。
vi.mock('@/components/ui/dialog', () => {
  const passthrough =
    (tag: string) =>
    ({ children }: { children?: ReactNode }) => <div data-stub={tag}>{children}</div>
  return {
    Dialog: passthrough('dialog'),
    DialogContent: passthrough('dialog-content'),
    DialogHeader: passthrough('dialog-header'),
    DialogTitle: passthrough('dialog-title'),
    DialogDescription: passthrough('dialog-description'),
  }
})

const account: AccountRow = {
  id: 5,
  name: 'GitHub 工作号',
  identifier: '007-Dev@example.com',
  email: 'dev@example.com',
  tags: ['work'],
  password_location: '1Password / 工作保险库',
  notes: '每天逛逛',
  is_active: true,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
}

beforeEach(() => {
  mocks.invalidate.mockClear()
  mocks.create.mockClear()
  mocks.update.mockClear()
})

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

  it('creates an account with trimmed fields and null empty optionals, then invalidates list and tags', async () => {
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)
    expect(mocks.mutationFn).toBeDefined()
    await mocks.mutationFn?.({
      name: '  GitHub 工作号  ',
      identifier: '  007Dev@Example.com  ',
      email: '',
      tags: ['work'],
      tagInput: '',
      passwordLocation: '',
      notes: '',
      isActive: true,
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
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
  })

  it('updates the edited account in place with the same body shape', async () => {
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={account} />)
    await mocks.mutationFn?.({
      name: 'GitHub 工作号',
      identifier: '007-Dev@example.com',
      email: '',
      tags: [],
      tagInput: '',
      passwordLocation: '1Password / 个人',
      notes: '',
      isActive: false,
    })

    expect(mocks.update).toHaveBeenCalledWith(5, {
      name: 'GitHub 工作号',
      identifier: '007-Dev@example.com',
      email: null,
      tags: [],
      password_location: '1Password / 个人',
      notes: null,
      is_active: false,
    })
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
  })

  it('notifies with the display label and closes the dialog on create success', async () => {
    const onOpenChange = vi.fn()
    const created: AccountRow = {
      id: 9,
      name: null,
      identifier: '007-Dev',
      email: null,
      tags: [],
      password_location: null,
      notes: null,
      is_active: true,
      created_at: '2026-12-12T00:00:00.000Z',
      updated_at: '2026-12-12T00:00:00.000Z',
    }
    renderToStaticMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    await mocks.onSuccess?.(created)

    // 无名称的新账号用登录账号作为提示名；随后关闭弹窗，由页面保持筛选与分页。
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已新建账号「007-Dev」', { duration: 4000 })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
