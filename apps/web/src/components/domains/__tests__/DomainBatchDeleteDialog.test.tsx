import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { domainsQueryKey, tagsQueryKey } from '@/api'
import type { SelectedDomain } from '../domain-selection'
import { DomainBatchDeleteDialog } from '../DomainBatchDeleteDialog'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  removeDomains: vi.fn().mockResolvedValue({ deleted: [], failed: [] }),
  mutationFn: undefined as
    | ((
        items: SelectedDomain[],
      ) => Promise<{ deletedCount: number; failedItems: SelectedDomain[] }>)
    | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: {
    mutationFn: (
      items: SelectedDomain[],
    ) => Promise<{ deletedCount: number; failedItems: SelectedDomain[] }>
  }) => {
    mocks.mutationFn = options.mutationFn
    return { isPending: false, mutate: vi.fn() }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  removeDomains: mocks.removeDomains,
}))

// AlertDialog 的内容经 Portal 挂载，静态渲染输出为空；这里用透传桩替代，只验证文案与列表的组合。
vi.mock('@/components/ui/alert-dialog', () => {
  const passthrough =
    (tag: string) =>
    ({ children }: { children?: React.ReactNode }) => <div data-stub={tag}>{children}</div>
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

const items: SelectedDomain[] = [
  { id: 1, name: 'alpha.example.com' },
  { id: 2, name: 'beta.example.com' },
]

describe('DomainBatchDeleteDialog', () => {
  it('shows the count in the title and lists the pending domains', () => {
    const markup = renderToStaticMarkup(
      <DomainBatchDeleteDialog
        open
        onOpenChange={vi.fn()}
        items={items}
        onAllDeleted={vi.fn()}
        onPartialDeleted={vi.fn()}
      />,
    )

    expect(markup).toContain('删除选中的 2 个域名？')
    expect(markup).toContain('将删除 2 个域名，删除后无法恢复。')
    expect(markup).toContain('alpha.example.com')
    expect(markup).toContain('beta.example.com')
    expect(markup).toContain('overflow-y-auto')
  })

  it('renders nothing when the target list is empty', () => {
    const markup = renderToStaticMarkup(
      <DomainBatchDeleteDialog
        open
        onOpenChange={vi.fn()}
        items={[]}
        onAllDeleted={vi.fn()}
        onPartialDeleted={vi.fn()}
      />,
    )

    expect(markup).not.toContain('删除选中的')
  })

  it('deletes concurrently and invalidates the domain and tag queries', async () => {
    mocks.removeDomains.mockClear()
    mocks.invalidate.mockClear()
    mocks.removeDomains.mockResolvedValue({ deleted: [1, 2], failed: [] })
    renderToStaticMarkup(
      <DomainBatchDeleteDialog
        open
        onOpenChange={vi.fn()}
        items={items}
        onAllDeleted={vi.fn()}
        onPartialDeleted={vi.fn()}
      />,
    )
    expect(mocks.mutationFn).toBeDefined()
    await expect(mocks.mutationFn?.(items)).resolves.toEqual({
      deletedCount: 2,
      failedItems: [],
    })
    expect(mocks.removeDomains).toHaveBeenCalledWith([1, 2])
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: tagsQueryKey })
  })

  it('keeps only the failed items when a batch partially fails', async () => {
    mocks.removeDomains.mockResolvedValue({ deleted: [1], failed: [2] })
    await expect(mocks.mutationFn?.(items)).resolves.toEqual({
      deletedCount: 1,
      failedItems: [{ id: 2, name: 'beta.example.com' }],
    })
  })
})
