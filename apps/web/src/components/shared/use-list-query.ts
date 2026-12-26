import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'

/** 搜索输入停止输入多久后发起请求。 */
const SEARCH_DEBOUNCE_MS = 300

/**
 * 搜索防抖是否还在间隙里：输入框现值（去空格）尚未提交为查询条件，列表仍是
 * 上一个搜索词的结果。间隙里站点页与域名页都忽略新建勾选，避免勾出一份绑定
 * 到未提交搜索词、防抖提交后可能对不上新结果的选择。
 */
export function searchDebouncePending(searchInput: string, committedQ: string): boolean {
  return searchInput.trim() !== committedQ
}

/** 列表条件中与搜索、分页相关的公共部分。 */
interface ListQueryState {
  q: string
  page: number
}

/** 列表 hook 需要派发的动作：防抖搜索与页码回落。 */
export type ListQueryAction =
  { type: 'search'; q: string } | { type: 'clampPage'; total: number; pageSize: number }

export interface UseListQueryOptions<
  S extends ListQueryState,
  P,
  D extends { total: number; pageSize: number },
> {
  state: S
  dispatch: (action: ListQueryAction) => void
  toParams: (state: S) => P
  queryKey: (params: P) => readonly unknown[]
  fetcher: (params: P) => Promise<D>
  /** 为 false 时暂停请求（如列表视图未挂载）；默认 true，不影响既有调用方。 */
  enabled?: boolean
}

/**
 * 列表查询的公共骨架：搜索输入单独保存以便即时回显，300ms 后才写入查询条件；
 * 条件变化由调用方 reducer 重置页码，总数减少时回落到最后一页。
 */
export function useListQuery<
  S extends ListQueryState,
  P,
  D extends { total: number; pageSize: number },
>({ state, dispatch, toParams, queryKey, fetcher, enabled = true }: UseListQueryOptions<S, P, D>) {
  const [searchInput, setSearchInput] = useState('')
  // 输入法组合输入期间（compositionstart 到 compositionend）暂停防抖提交，
  // 避免用拼音等中间文本发起请求；组合结束后再按原防抖提交上屏后的值。
  const [searchComposing, setSearchComposing] = useState(false)

  useEffect(() => {
    if (searchComposing) return
    const q = searchInput.trim()
    if (q === state.q) return
    const timer = setTimeout(() => dispatch({ type: 'search', q }), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput, searchComposing, state.q, dispatch])

  const params = useMemo(() => toParams(state), [state, toParams])
  const query = useQuery({ queryKey: queryKey(params), queryFn: () => fetcher(params), enabled })

  useEffect(() => {
    if (!query.data) return
    dispatch({ type: 'clampPage', total: query.data.total, pageSize: query.data.pageSize })
  }, [query.data, dispatch])

  return { searchInput, setSearchInput, setSearchComposing, query }
}

/**
 * 列表是否处于加载态：页码超出总页数时（结果为空但总数大于零）先保持加载态，
 * 等待 clampPage 回落到最后一页，避免闪出错误的空状态。
 */
export function listPageLoading(
  query: { isPending: boolean; isError: boolean },
  rows: readonly unknown[],
  total: number,
): boolean {
  return !query.isError && (query.isPending || (rows.length === 0 && total > 0))
}
