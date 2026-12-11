import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { siteCategoriesQueryKey, sitesQueryKey } from '@/api'
import type { SiteRow } from '@/api'
import { SiteFormDialog } from '../SiteFormDialog'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  create: vi.fn().mockResolvedValue({ id: 1 }),
  update: vi.fn().mockResolvedValue({ id: 1 }),
  mutationFn: undefined as ((values: unknown) => Promise<unknown>) | undefined,
  queryOptions: undefined as { enabled?: boolean } | undefined,
  categories: { categories: [{ name: '论坛', count: 3 }] } as
    { categories: { name: string; count: number }[] } | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: { mutationFn: (values: unknown) => Promise<unknown> }) => {
    mocks.mutationFn = options.mutationFn
    return { isPending: false, mutate: vi.fn() }
  },
  useQuery: (options: { enabled?: boolean }) => {
    mocks.queryOptions = options
    return { data: mocks.categories }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  createSite: mocks.create,
  updateSite: mocks.update,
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

const site: SiteRow = {
  id: 5,
  name: 'V2EX',
  url: 'https://v2ex.com',
  category: '论坛',
  icon_url: null,
  notes: '每天逛逛',
  is_active: true,
}

beforeEach(() => {
  mocks.invalidate.mockClear()
  mocks.create.mockClear()
  mocks.update.mockClear()
})

describe('SiteFormDialog', () => {
  it('renders the create title, all five fields with placeholders and the icon preview', () => {
    const markup = renderToStaticMarkup(<SiteFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('新建站点')
    expect(markup).toContain('例如 Cloudflare、V2EX')
    expect(markup).toContain('https://example.com')
    expect(markup).toContain('可选，例如 论坛、工具')
    expect(markup).toContain('可选，留空则自动使用网站图标')
    expect(markup).toContain('取消')
    expect(markup).toContain('新建</button>')
    expect(markup).not.toContain('aria-invalid="true"')
    // 无错误时错误文字的 id 与 aria-describedby 都不出现。
    expect(markup).not.toContain('aria-describedby')
    expect(markup).not.toContain('site-form-name-error')
    // 图标预览始终渲染（名称首字），无图标来源时没有 <img>。
    expect(markup).toContain('rounded-md')
    expect(markup).not.toContain('<img')
  })

  it('renders the edit title and the save button when editing', () => {
    const markup = renderToStaticMarkup(<SiteFormDialog open onOpenChange={vi.fn()} site={site} />)

    expect(markup).toContain('编辑站点')
    expect(markup).toContain('保存</button>')
    expect(markup).not.toContain('新建站点')
  })

  it('lists existing categories as toggleable shortcut buttons with aria-pressed', () => {
    const markup = renderToStaticMarkup(<SiteFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('role="group"')
    expect(markup).toContain('aria-label="已建分类"')
    expect(markup).toContain('aria-pressed="false"')
    expect(markup).toContain('论坛')
  })

  it('hides the category shortcuts while the categories query fails', () => {
    mocks.categories = undefined
    const markup = renderToStaticMarkup(<SiteFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).not.toContain('aria-label="已建分类"')
  })

  it('requests categories only while the dialog is open', () => {
    renderToStaticMarkup(<SiteFormDialog open onOpenChange={vi.fn()} />)
    expect(mocks.queryOptions?.enabled).toBe(true)

    renderToStaticMarkup(<SiteFormDialog open={false} onOpenChange={vi.fn()} />)
    expect(mocks.queryOptions?.enabled).toBe(false)
  })

  it('creates a site with trimmed fields and null empty optionals, then invalidates both queries', async () => {
    renderToStaticMarkup(<SiteFormDialog open onOpenChange={vi.fn()} />)
    expect(mocks.mutationFn).toBeDefined()
    await mocks.mutationFn?.({
      name: '  V2EX  ',
      url: '  https://v2ex.com  ',
      category: '  论坛  ',
      iconUrl: '',
      notes: '',
    })

    expect(mocks.create).toHaveBeenCalledWith({
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: '论坛',
      icon_url: null,
      notes: null,
    })
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
  })

  it('updates the edited site in place with the same body shape', async () => {
    renderToStaticMarkup(<SiteFormDialog open onOpenChange={vi.fn()} site={site} />)
    await mocks.mutationFn?.({
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: '工具',
      iconUrl: '',
      notes: '',
    })

    expect(mocks.update).toHaveBeenCalledWith(5, {
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: '工具',
      icon_url: null,
      notes: null,
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })
})
