import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { tagsQueryKey } from '@/api'
import { DomainToolbar } from '../DomainToolbar'

const selects = vi.hoisted(() => ({
  values: [] as { value: string; onValueChange: (value: string) => void }[],
}))

vi.mock('@/components/ui/select', () => ({
  Select: (props: {
    value: string
    onValueChange: (value: string) => void
    children: React.ReactNode
  }) => {
    selects.values.push(props)
    return <div>{props.children}</div>
  },
  SelectContent: (props: { children: React.ReactNode }) => <div>{props.children}</div>,
  SelectItem: (props: { value: string; children: React.ReactNode }) => (
    <div data-value={props.value}>{props.children}</div>
  ),
  SelectTrigger: (props: { children: React.ReactNode }) => <div>{props.children}</div>,
  SelectValue: () => null,
}))

describe('tag filter selection', () => {
  it('keeps a tag named all distinct from the all-tags option', () => {
    const client = new QueryClient()
    client.setQueryData(tagsQueryKey, { tags: [{ name: 'all' }] })
    const onTagChange = vi.fn()
    selects.values = []
    const markup = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <DomainToolbar
          searchInput=""
          onSearchChange={vi.fn()}
          status="all"
          onStatusChange={vi.fn()}
          tag="all"
          onTagChange={onTagChange}
          site={null}
          onSiteChange={vi.fn()}
          sort="id"
          order="asc"
          onSortChange={vi.fn()}
          onCreate={vi.fn()}
        />
      </QueryClientProvider>,
    )
    expect(markup).toContain('data-value="all">全部标签')
    expect(markup).toContain('data-value="tag:all">all')
    expect(selects.values[1].value).toBe('tag:all')
    selects.values[1].onValueChange('tag:all')
    selects.values[1].onValueChange('all')
    expect(onTagChange.mock.calls).toEqual([['all'], [null]])
  })
})
