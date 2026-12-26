import type {
  OperationLogAction,
  OperationLogModule,
  OperationLogRange,
  OperationLogResult,
} from '@loom/contracts/operation-logs'
import type { OperationLogListParams } from '@/api'
import { DOMAIN_NAME_MAX_LENGTH } from '@loom/contracts/domains'
import { OPERATION_LOG_ACTIONS_BY_MODULE } from '@loom/contracts/operation-logs'
import { clampPage } from '@/components/shared/clamp-page'
import { LIST_PAGE_SIZE_OPTIONS, withPageSize } from '@/components/shared/list-pagination'

/** 搜索词上限与服务端一致（域名最大长度 253）。 */
export const OPERATION_LOG_SEARCH_MAX_LENGTH = DOMAIN_NAME_MAX_LENGTH

/** 默认每页 20 条，与服务端默认值一致；不持久化。 */
export const OPERATION_LOGS_DEFAULT_PAGE_SIZE = 20

/** 每页条数可选项。 */
export const OPERATION_LOGS_PAGE_SIZE_OPTIONS = LIST_PAGE_SIZE_OPTIONS

export const OPERATION_LOGS_DEFAULT_RANGE: OperationLogRange = '7d'

/** 时间范围选项（下拉顺序）：今天、最近 7 / 14 / 30 天。 */
export const OPERATION_LOG_RANGE_OPTIONS = [
  { value: 'today', label: '今天' },
  { value: '7d', label: '最近 7 天' },
  { value: '14d', label: '最近 14 天' },
  { value: '30d', label: '最近 30 天' },
] as const satisfies readonly { value: OperationLogRange; label: string }[]

/** 结果分段筛选项：全部、成功、失败、部分完成（部分完成可单独筛出）。 */
export const OPERATION_LOG_RESULT_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'success', label: '成功' },
  { value: 'failure', label: '失败' },
  { value: 'partial', label: '部分完成' },
] as const

/** 结果筛选取值；all 表示不筛选。 */
export type OperationLogResultFilter = 'all' | OperationLogResult

/** 操作日志页查询条件；页码与每页条数独立于筛选条件管理。 */
export interface OperationLogListState {
  q: string
  range: OperationLogRange
  result: OperationLogResultFilter
  module: OperationLogModule | null
  action: OperationLogAction | null
  page: number
  pageSize: number
}

export const initialOperationLogListState: OperationLogListState = {
  q: '',
  range: OPERATION_LOGS_DEFAULT_RANGE,
  result: 'all',
  module: null,
  action: null,
  page: 1,
  pageSize: OPERATION_LOGS_DEFAULT_PAGE_SIZE,
}

export type OperationLogListAction =
  | { type: 'search'; q: string }
  | { type: 'range'; range: OperationLogRange }
  | { type: 'result'; result: OperationLogResultFilter }
  | { type: 'module'; module: OperationLogModule | null }
  | { type: 'action'; action: OperationLogAction | null }
  | { type: 'page'; page: number }
  | { type: 'pageSize'; pageSize: number }
  | { type: 'clearFacetFilters' }
  | { type: 'resetFilters' }
  | { type: 'clampPage'; total: number; pageSize: number }

/** 该操作类型是否允许出现在指定模块下；未指定模块时任意封闭枚举值都可选。 */
export function isOperationLogActionAllowed(
  module: OperationLogModule | null,
  action: OperationLogAction | null,
): boolean {
  if (action === null) return true
  if (module === null) return true
  return (OPERATION_LOG_ACTIONS_BY_MODULE[module] as readonly OperationLogAction[]).includes(action)
}

/**
 * 操作日志筛选 reducer：
 * - 搜索词去首尾空格后比较，变化才回到第 1 页；
 * - 范围、结果、模块或操作类型变化回到第 1 页；模块变化会清掉不兼容的操作类型，
 *   避免选出服务端无结果的矛盾组合；
 * - resetFilters 恢复默认最近 7 天并清空其余条件，保留每页条数；
 * - 页码下限 1，超出可选项的每页条数被忽略。
 */
export function operationLogListReducer(
  state: OperationLogListState,
  action: OperationLogListAction,
): OperationLogListState {
  switch (action.type) {
    case 'search': {
      const q = action.q.trim()
      return q === state.q ? state : { ...state, q, page: 1 }
    }
    case 'range':
      return action.range === state.range ? state : { ...state, range: action.range, page: 1 }
    case 'result':
      return action.result === state.result ? state : { ...state, result: action.result, page: 1 }
    case 'module': {
      if (action.module === state.module) return state
      const actionValue = isOperationLogActionAllowed(action.module, state.action)
        ? state.action
        : null
      return { ...state, module: action.module, action: actionValue, page: 1 }
    }
    case 'action': {
      if (action.action === state.action) return state
      if (!isOperationLogActionAllowed(state.module, action.action)) return state
      return { ...state, action: action.action, page: 1 }
    }
    case 'page': {
      const page = Math.max(1, action.page)
      return page === state.page ? state : { ...state, page }
    }
    case 'pageSize':
      return withPageSize(state, action.pageSize)
    case 'clearFacetFilters':
      return state.module === null && state.action === null
        ? state
        : { ...state, module: null, action: null, page: 1 }
    case 'resetFilters':
      return {
        ...state,
        q: '',
        range: OPERATION_LOGS_DEFAULT_RANGE,
        result: 'all',
        module: null,
        action: null,
        page: 1,
      }
    case 'clampPage': {
      const page = clampPage(state.page, action.total, action.pageSize)
      return page === state.page ? state : { ...state, page }
    }
  }
}

/** 是否存在搜索、范围（偏离默认 7 天）、结果或模块/操作类型筛选。 */
export function hasActiveOperationLogFilters(state: OperationLogListState): boolean {
  return (
    state.q !== '' ||
    state.range !== OPERATION_LOGS_DEFAULT_RANGE ||
    state.result !== 'all' ||
    state.module !== null ||
    state.action !== null
  )
}

/**
 * 把查询条件转换为请求参数：
 * - range 始终发送（默认 7d）；
 * - tzOffset 仅在 range=today 时发送，值为本地相对 UTC 的分钟偏移（东为正）；
 * - 其余已生效筛选为空时省略，由服务端使用默认值。
 */
export function toOperationLogListParams(
  state: OperationLogListState,
  now: Date = new Date(),
): OperationLogListParams {
  return {
    range: state.range,
    tzOffset: state.range === 'today' ? -now.getTimezoneOffset() : undefined,
    result: state.result === 'all' ? undefined : state.result,
    module: state.module ?? undefined,
    action: state.action ?? undefined,
    q: state.q || undefined,
    page: state.page,
    pageSize: state.pageSize,
  }
}
