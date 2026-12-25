import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountEmailsQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  accountsQueryKey,
  sitesQueryKey,
} from '@/api'
import type { AccountRow } from '@/api'
import { ApiError } from '@/api/client'
import {
  applyPatchedAccount,
  shouldRestoreToggleFocus,
  useAccountToggle,
} from '../use-account-toggle'
import { makeAccount } from './account-fixture'

interface ToggleVariables {
  account: AccountRow
  active: boolean
}

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  update: vi.fn(),
  mutate: vi.fn(),
  mutation: {} as {
    mutationFn?: (variables: ToggleVariables) => Promise<void>
    onSuccess?: (data: unknown, variables: ToggleVariables) => void
    onError?: (error: unknown, variables: ToggleVariables) => void
    onSettled?: (data: unknown, error: unknown, variables: ToggleVariables) => void
  },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: {
    mutationFn: (variables: ToggleVariables) => Promise<void>
    onSuccess: (data: unknown, variables: ToggleVariables) => void
    onError: (error: unknown, variables: ToggleVariables) => void
    onSettled: (data: unknown, error: unknown, variables: ToggleVariables) => void
  }) => {
    mocks.mutation = options
    return { isPending: false, mutate: mocks.mutate }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  updateAccount: mocks.update,
}))
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }))

const account = makeAccount()

let captured:
  { togglingIds: ReadonlySet<number>; toggleActive: (account: AccountRow) => void } | undefined
const focusSpy = vi.fn()
const fallbackFocusRef: { current: HTMLElement | null } = {
  // focusFirstVisible 只需要 isConnected / getClientRects / focus 这三个成员。
  current: {
    isConnected: true,
    getClientRects: () => [{ length: 1 }],
    focus: focusSpy,
  } as unknown as HTMLElement,
}

function Consumer({
  activeFilter,
  onPatched,
}: {
  activeFilter: 'all' | 'active' | 'inactive'
  onPatched?: (account: AccountRow) => void
}) {
  captured = useAccountToggle({ fallbackFocusRef, activeFilter, onPatched })
  return null
}

function renderHook(
  activeFilter: 'all' | 'active' | 'inactive' = 'all',
  onPatched?: (account: AccountRow) => void,
) {
  captured = undefined
  renderToStaticMarkup(<Consumer activeFilter={activeFilter} onPatched={onPatched} />)
}

/** 让 document.activeElement 表现为位于某账号行内；null 表示焦点在行外（搜索框、弹窗等）。 */
function stubFocusedRow(rowId: number | null) {
  vi.stubGlobal('document', {
    activeElement:
      rowId === null ? null : { closest: () => ({ getAttribute: () => String(rowId) }) },
  })
}

beforeEach(() => {
  vi.unstubAllGlobals()
  mocks.invalidate.mockClear()
  mocks.update.mockReset()
  mocks.mutate.mockClear()
  mocks.toastSuccess.mockClear()
  mocks.toastError.mockClear()
  focusSpy.mockClear()
})

describe('useAccountToggle', () => {
  it('ignores repeated triggers for the same row while its request is pending', () => {
    renderHook()

    captured?.toggleActive(account)
    captured?.toggleActive(account)

    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(mocks.mutate).toHaveBeenCalledWith({ account, active: false })
  })

  it('keeps other rows operable while one row is pending', () => {
    renderHook()
    const other: AccountRow = { ...account, id: 2, identifier: 'ops@example.com', name: null }

    captured?.toggleActive(account)
    captured?.toggleActive(other)

    expect(mocks.mutate).toHaveBeenCalledTimes(2)
  })

  it('re-enables a row after its request settles', () => {
    renderHook()

    captured?.toggleActive(account)
    mocks.mutation.onSettled?.(undefined, null, { account, active: false })
    captured?.toggleActive(account)

    expect(mocks.mutate).toHaveBeenCalledTimes(2)
  })

  it('patches only is_active and invalidates just the accounts list', async () => {
    mocks.update.mockResolvedValue({ ...account, is_active: false })
    renderHook()

    await mocks.mutation.mutationFn?.({ account, active: false })

    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledWith(1, { is_active: false })
    expect(mocks.invalidate).toHaveBeenCalledTimes(1)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
  })

  it('announces the resulting state on success', async () => {
    mocks.update.mockResolvedValue({ ...account, is_active: false })
    renderHook()

    await mocks.mutation.onSuccess?.(undefined, { account, active: false })

    expect(mocks.toastSuccess).toHaveBeenCalledWith('已停用「GitHub 工作号」', { duration: 4000 })
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('keeps the list cache when the request fails and reports the reason', async () => {
    mocks.update.mockRejectedValue(new ApiError(500, 'request_failed'))
    renderHook()

    await expect(mocks.mutation.mutationFn?.({ account, active: false })).rejects.toThrow()
    mocks.mutation.onError?.(new ApiError(500, 'request_failed'), { account, active: false })

    // 失败不做乐观更新也不失效列表，开关保持原值。
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith('停用「GitHub 工作号」失败', {
      description: '操作失败（request_failed）',
      duration: 6000,
    })
  })

  it('leaves site list caches alone on success — active state does not change site counts', async () => {
    mocks.update.mockResolvedValue({ ...account, is_active: false })
    renderHook()

    await mocks.mutation.mutationFn?.({ account, active: false })

    // 启停不改站点数（account_count 统计全部关联账号，与启用状态无关）：不重取站点列表。
    expect(mocks.invalidate).not.toHaveBeenCalledWith({
      queryKey: sitesQueryKey,
      refetchType: 'none',
    })
  })

  it('refreshes list, site, tag and email caches and moves focus out of the vanished row on 404', async () => {
    stubFocusedRow(account.id)
    renderHook()

    mocks.mutation.onError?.(new ApiError(404, 'not_found'), { account, active: false })

    // 账号已被删除：列表与站点、标签、邮箱候选都要刷新，焦点先移到稳定控件再等行消失；
    // 其站点关联随之消失，站点列表账号数也一并标记过期。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountEmailsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey, refetchType: 'none' })
    expect(focusSpy).toHaveBeenCalledTimes(1)
    expect(mocks.toastError).toHaveBeenCalledWith('停用「GitHub 工作号」失败', {
      description: '该账号不存在或已被删除',
      duration: 6000,
    })
  })

  it('leaves focus alone on 404 when the row no longer holds it', async () => {
    stubFocusedRow(null)
    renderHook()

    mocks.mutation.onError?.(new ApiError(404, 'not_found'), { account, active: false })

    expect(mocks.invalidate).toHaveBeenCalledTimes(5)
    expect(focusSpy).not.toHaveBeenCalled()
  })

  it('skips the failure toast and leaves caches alone on 401', async () => {
    stubFocusedRow(account.id)
    renderHook()

    // 会话过期由全局处理接管：不弹启停失败的 toast，也不动缓存或焦点。
    mocks.mutation.onError?.(new ApiError(401, 'unauthorized'), { account, active: false })

    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(focusSpy).not.toHaveBeenCalled()
  })

  it('moves focus to the fallback control when the focused row vanishes under the active filter', async () => {
    mocks.update.mockResolvedValue({ ...account, is_active: false })
    stubFocusedRow(account.id)

    // 「启用」筛选下把账号停用，刷新后这一行会消失，焦点仍在行内时才移到稳定控件。
    renderHook('active')
    await mocks.mutation.mutationFn?.({ account, active: false })
    expect(focusSpy).toHaveBeenCalledTimes(1)
  })

  it('leaves focus alone when it already moved out of the vanished row', async () => {
    mocks.update.mockResolvedValue({ ...account, is_active: false })

    // 请求期间用户把焦点移到搜索框继续输入：旧响应不应把焦点抢回新建按钮。
    stubFocusedRow(null)
    renderHook('active')
    await mocks.mutation.mutationFn?.({ account, active: false })
    expect(focusSpy).not.toHaveBeenCalled()
  })

  it('leaves focus alone when another row holds it', async () => {
    mocks.update.mockResolvedValue({ ...account, is_active: false })

    stubFocusedRow(2)
    renderHook('active')
    await mocks.mutation.mutationFn?.({ account, active: false })
    expect(focusSpy).not.toHaveBeenCalled()
  })

  it('leaves focus alone when the current filter keeps the row', async () => {
    mocks.update.mockResolvedValue({ ...account, is_active: false })

    // 请求期间筛选已切到「全部状态」，行不会消失，焦点不应被抢走。
    stubFocusedRow(account.id)
    renderHook('all')
    await mocks.mutation.mutationFn?.({ account, active: false })
    expect(focusSpy).not.toHaveBeenCalled()
  })

  it('reports the PATCH result so the detail snapshot can follow the new state', async () => {
    const updated: AccountRow = { ...account, is_active: false }
    mocks.update.mockResolvedValue(updated)
    const onPatched = vi.fn()
    renderHook('all', onPatched)

    await mocks.mutation.mutationFn?.({ account, active: false })

    expect(onPatched).toHaveBeenCalledTimes(1)
    expect(onPatched).toHaveBeenCalledWith(updated)
  })

  it('does not report a detail update when the PATCH fails', async () => {
    mocks.update.mockRejectedValue(new ApiError(500, 'request_failed'))
    const onPatched = vi.fn()
    renderHook('active', onPatched)

    await expect(mocks.mutation.mutationFn?.({ account, active: false })).rejects.toThrow()
    expect(onPatched).not.toHaveBeenCalled()
  })

  it('keeps a filtered-out detail row showing the new state and lets it be re-enabled', async () => {
    let snapshot: AccountRow | null = account
    const onPatched = (updated: AccountRow) => {
      snapshot = applyPatchedAccount(snapshot, updated)
    }
    mocks.update.mockResolvedValueOnce({ ...account, is_active: false })
    renderHook('active', onPatched)

    await mocks.mutation.mutationFn?.({ account, active: false })

    // 行从「启用」筛选结果中消失后，详情实时推导找不到该行，回退到快照。
    const rowsAfterDisable: AccountRow[] = []
    const liveDetail = rowsAfterDisable.find((item) => item.id === account.id) ?? snapshot
    expect(liveDetail).toMatchObject({ id: account.id, is_active: false })
    if (liveDetail === null) throw new Error('详情快照应保留当前账号')

    // 据此重新启用：请求携带的是新状态推出的 active=true。
    captured?.toggleActive(liveDetail)
    expect(mocks.mutate).toHaveBeenLastCalledWith({ account: liveDetail, active: true })

    mocks.update.mockResolvedValueOnce({ ...account, is_active: true })
    await mocks.mutation.mutationFn?.({ account: liveDetail, active: true })
    expect(snapshot).toMatchObject({ id: account.id, is_active: true })
  })
})

describe('applyPatchedAccount', () => {
  const other: AccountRow = { ...account, id: 2, identifier: 'other@example.com' }

  it('replaces the matching snapshot with the PATCH result', () => {
    const updated: AccountRow = { ...account, is_active: false, name: '已改名' }

    expect(applyPatchedAccount(account, updated)).toBe(updated)
  })

  it('does not reopen a closed detail or overwrite another account snapshot', () => {
    const updated: AccountRow = { ...account, is_active: false }

    // 晚到的响应不能把已关闭的详情重新打开，也不能把详情串到别的账号。
    expect(applyPatchedAccount(null, updated)).toBeNull()
    expect(applyPatchedAccount(other, updated)).toBe(other)
  })
})

describe('shouldRestoreToggleFocus', () => {
  it('only asks to move focus when a focused row will be filtered out', () => {
    expect(shouldRestoreToggleFocus('active', false, true)).toBe(true)
    expect(shouldRestoreToggleFocus('inactive', true, true)).toBe(true)

    expect(shouldRestoreToggleFocus('active', false, false)).toBe(false)
    expect(shouldRestoreToggleFocus('inactive', true, false)).toBe(false)
    expect(shouldRestoreToggleFocus('all', false, true)).toBe(false)
    expect(shouldRestoreToggleFocus('active', true, true)).toBe(false)
    expect(shouldRestoreToggleFocus('inactive', false, true)).toBe(false)
  })
})
