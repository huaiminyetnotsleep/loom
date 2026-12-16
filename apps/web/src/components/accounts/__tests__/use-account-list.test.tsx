import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { accountsQueryKey } from '@/api'
import { initialAccountListState } from '../account-list-query'
import { useAccountList } from '../use-account-list'

const mocks = vi.hoisted(() => ({
  options: undefined as { queryKey: readonly unknown[] } | undefined,
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey: readonly unknown[] }) => {
    mocks.options = options
    return { data: undefined }
  },
}))

function ListConsumer() {
  useAccountList()
  return null
}

describe('useAccountList', () => {
  it('queries the accounts list key built from the committed state', () => {
    renderToStaticMarkup(<ListConsumer />)

    // 查询键只来自已提交的查询条件（state.q），不来自正在输入的 searchInput：
    // 搜索输入经 300ms 防抖写入 state 后才会出现在请求里。
    expect(mocks.options?.queryKey).toEqual([
      ...accountsQueryKey,
      {
        q: undefined,
        tag: undefined,
        site: undefined,
        active: undefined,
        page: initialAccountListState.page,
        pageSize: initialAccountListState.pageSize,
      },
    ])
  })

  it('does not retain previous page data as placeholder data', () => {
    renderToStaticMarkup(<ListConsumer />)
    expect(mocks.options).toBeDefined()
    expect(mocks.options).not.toHaveProperty('placeholderData')
  })
})
