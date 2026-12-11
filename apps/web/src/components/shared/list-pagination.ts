/** 每页条数的可选项，域名与站点列表共用。 */
export const LIST_PAGE_SIZE_OPTIONS: readonly number[] = [20, 50, 100]

/**
 * 每页条数变化：只接受可选项，与当前值相同则原样返回，改变后回到第 1 页。
 * 域名与站点的 reducer 共用这一规则，避免两处选项不一致。
 */
export function withPageSize<T extends { page: number; pageSize: number }>(
  state: T,
  pageSize: number,
): T {
  if (!LIST_PAGE_SIZE_OPTIONS.includes(pageSize) || pageSize === state.pageSize) return state
  return { ...state, pageSize, page: 1 }
}
