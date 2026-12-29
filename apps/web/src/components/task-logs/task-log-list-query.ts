import type {
  TaskLogRange,
  TaskLogResult,
  TaskLogTaskType,
  TaskLogTriggerSource,
} from '@loom/contracts/task-logs'
import { TASK_LOG_RESULTS, TASK_LOG_TASK_TYPES } from '@loom/contracts/task-logs'
import type { TaskLogListParams } from '@/api'
import { clampPage } from '@/components/shared/clamp-page'
import { LIST_PAGE_SIZE_OPTIONS, withPageSize } from '@/components/shared/list-pagination'
import { RESULT_LABELS, TASK_TYPE_LABELS, TRIGGER_SOURCE_LABELS } from './task-log-labels'

/** 默认每页 20 条，与服务端默认值一致；不持久化。 */
export const TASK_LOGS_DEFAULT_PAGE_SIZE = 20

/** 每页条数可选项。 */
export const TASK_LOGS_PAGE_SIZE_OPTIONS = LIST_PAGE_SIZE_OPTIONS

export const TASK_LOGS_DEFAULT_RANGE: TaskLogRange = '7d'

/** 时间范围选项（下拉顺序）：今天、最近 7 / 14 / 30 天。 */
export const TASK_LOG_RANGE_OPTIONS = [
  { value: 'today', label: '今天' },
  { value: '7d', label: '最近 7 天' },
  { value: '14d', label: '最近 14 天' },
  { value: '30d', label: '最近 30 天' },
] as const satisfies readonly { value: TaskLogRange; label: string }[]

/** 执行结果筛选取值；all 表示不筛选。 */
export type TaskLogResultFilter = 'all' | TaskLogResult

/** 结果分段筛选项：全部与七种结果，顺序与状态含义保持一致。 */
export const TASK_LOG_RESULT_OPTIONS = [
  { value: 'all', label: '全部' },
  ...TASK_LOG_RESULTS.map((value) => ({ value, label: RESULT_LABELS[value] })),
] as const satisfies readonly { value: TaskLogResultFilter; label: string }[]

export const TASK_LOG_TYPE_OPTIONS = TASK_LOG_TASK_TYPES.map((value) => ({
  value,
  label: TASK_TYPE_LABELS[value],
})) as readonly { value: TaskLogTaskType; label: string }[]

/** 来源下拉顺序：定时、手动、服务启动（与状态枚举顺序不同）。 */
export const TASK_LOG_TRIGGER_OPTIONS = (
  ['schedule', 'manual', 'startup'] as const satisfies readonly TaskLogTriggerSource[]
).map((value) => ({
  value,
  label: TRIGGER_SOURCE_LABELS[value],
})) as readonly { value: TaskLogTriggerSource; label: string }[]

/** 任务日志页查询条件；页码与每页条数独立于筛选条件管理。 */
export interface TaskLogListState {
  range: TaskLogRange
  type: TaskLogTaskType | null
  trigger: TaskLogTriggerSource | null
  result: TaskLogResultFilter
  page: number
  pageSize: number
}

export const initialTaskLogListState: TaskLogListState = {
  range: TASK_LOGS_DEFAULT_RANGE,
  type: null,
  trigger: null,
  result: 'all',
  page: 1,
  pageSize: TASK_LOGS_DEFAULT_PAGE_SIZE,
}

export type TaskLogListAction =
  | { type: 'range'; range: TaskLogRange }
  | { type: 'type'; taskType: TaskLogTaskType | null }
  | { type: 'trigger'; trigger: TaskLogTriggerSource | null }
  | { type: 'result'; result: TaskLogResultFilter }
  | { type: 'page'; page: number }
  | { type: 'pageSize'; pageSize: number }
  | { type: 'resetFilters' }
  | { type: 'clampPage'; total: number; pageSize: number }

/**
 * 任务日志筛选 reducer：
 * - 范围、任务类型、触发来源或结果变化都回到第 1 页；值未变化时原样返回；
 * - resetFilters 恢复默认最近 7 天并清空其余条件，保留每页条数；
 * - 页码下限 1，超出可选项的每页条数被忽略。
 */
export function taskLogListReducer(
  state: TaskLogListState,
  action: TaskLogListAction,
): TaskLogListState {
  switch (action.type) {
    case 'range':
      return action.range === state.range ? state : { ...state, range: action.range, page: 1 }
    case 'type':
      return action.taskType === state.type ? state : { ...state, type: action.taskType, page: 1 }
    case 'trigger':
      return action.trigger === state.trigger
        ? state
        : { ...state, trigger: action.trigger, page: 1 }
    case 'result':
      return action.result === state.result ? state : { ...state, result: action.result, page: 1 }
    case 'page': {
      const page = Math.max(1, action.page)
      return page === state.page ? state : { ...state, page }
    }
    case 'pageSize':
      return withPageSize(state, action.pageSize)
    case 'resetFilters':
      return {
        ...state,
        range: TASK_LOGS_DEFAULT_RANGE,
        type: null,
        trigger: null,
        result: 'all',
        page: 1,
      }
    case 'clampPage': {
      const page = clampPage(state.page, action.total, action.pageSize)
      return page === state.page ? state : { ...state, page }
    }
  }
}

/** 是否存在时间范围（偏离默认 7 天）、任务类型、触发来源或结果筛选。 */
export function hasActiveTaskLogFilters(state: TaskLogListState): boolean {
  return (
    state.range !== TASK_LOGS_DEFAULT_RANGE ||
    state.type !== null ||
    state.trigger !== null ||
    state.result !== 'all'
  )
}

/**
 * 把查询条件转换为请求参数：
 * - range 始终发送（默认 7d）；today 的日界由服务端按系统时区计算，不发送浏览器偏移；
 * - 其余未选择或为 all 的筛选省略，由服务端使用默认值。
 */
export function toTaskLogListParams(state: TaskLogListState): TaskLogListParams {
  return {
    range: state.range,
    type: state.type ?? undefined,
    trigger: state.trigger ?? undefined,
    result: state.result === 'all' ? undefined : state.result,
    page: state.page,
    pageSize: state.pageSize,
  }
}
