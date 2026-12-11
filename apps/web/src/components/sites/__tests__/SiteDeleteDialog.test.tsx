import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { siteCategoriesQueryKey, sitesQueryKey } from '@/api'
import type { SiteRow } from '@/api'
import { SiteDeleteDialog } from '../SiteDeleteDialog'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn().mockResolvedValue(undefined),
  mutationFn: undefined as ((id: number) => Promise<void>) | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: { mutationFn: (id: number) => Promise<void> }) => {
    mocks.mutationFn = options.mutationFn
    return { isPending: false, mutate: vi.fn() }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  removeSite: mocks.remove,
}))

// AlertDialog 的内容经 Portal 挂载，静态渲染输出为空；这里用透传替身验证文案与属性。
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

const site: SiteRow = {
  id: 3,
  name: 'Home NAS',
  url: 'http://nas.local:5000',
  category: null,
  icon_url: null,
  notes: null,
  is_active: true,
}

describe('SiteDeleteDialog', () => {
  it('shows the confirm copy with the site name', () => {
    const markup = renderToStaticMarkup(
      <SiteDeleteDialog open onOpenChange={vi.fn()} site={site} />,
    )

    expect(markup).toContain('删除站点')
    expect(markup).toContain('确定删除 Home NAS 吗？删除后无法恢复。')
    expect(markup).toContain('取消')
    expect(markup).toContain('删除')
  })

  it('renders no body when there is no target site', () => {
    const markup = renderToStaticMarkup(
      <SiteDeleteDialog open onOpenChange={vi.fn()} site={null} />,
    )

    expect(markup).not.toContain('删除站点')
  })

  it('invalidates the site and category queries after a successful delete', async () => {
    mocks.invalidate.mockClear()
    mocks.remove.mockClear()
    renderToStaticMarkup(<SiteDeleteDialog open onOpenChange={vi.fn()} site={site} />)
    expect(mocks.mutationFn).toBeDefined()
    await mocks.mutationFn?.(42)
    expect(mocks.remove).toHaveBeenCalledWith(42)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
  })
})
