import { describe, expect, it } from 'vitest'
import {
  hasActiveTaskLogFilters,
  initialTaskLogListState,
  TASK_LOG_RANGE_OPTIONS,
  TASK_LOG_RESULT_OPTIONS,
  TASK_LOG_TRIGGER_OPTIONS,
  TASK_LOG_TYPE_OPTIONS,
  TASK_LOGS_DEFAULT_PAGE_SIZE,
  taskLogListReducer,
  toTaskLogListParams,
  type TaskLogListState,
} from '../task-log-list-query'

const stateOnPageThree: TaskLogListState = {
  ...initialTaskLogListState,
  range: '30d',
  type: 'cleanup',
  trigger: 'startup',
  result: 'partial',
  page: 3,
  pageSize: 50,
}

describe('task log list options and defaults', () => {
  it('uses the documented default filters, 20 per page and Chinese labels', () => {
    expect(initialTaskLogListState).toEqual({
      range: '7d',
      type: null,
      trigger: null,
      result: 'all',
      page: 1,
      pageSize: TASK_LOGS_DEFAULT_PAGE_SIZE,
    })
    expect(TASK_LOG_RANGE_OPTIONS.map((option) => option.label)).toEqual([
      '今天',
      '最近 7 天',
      '最近 14 天',
      '最近 30 天',
    ])
    expect(TASK_LOG_RESULT_OPTIONS.map((option) => option.label)).toEqual([
      '全部',
      '执行中',
      '成功',
      '无待办',
      '已跳过',
      '部分失败或未完成',
      '失败',
      '结果未知',
    ])
    expect(TASK_LOG_TYPE_OPTIONS.map((option) => option.label)).toEqual([
      '通知任务',
      '数据清理',
      '测试通知',
      '域名到期提醒',
    ])
    expect(TASK_LOG_TRIGGER_OPTIONS.map((option) => option.label)).toEqual([
      '定时',
      '手动',
      '服务启动',
    ])
  })
})

describe('taskLogListReducer', () => {
  it('resets to page 1 when any filter changes and keeps the same object when unchanged', () => {
    expect(taskLogListReducer(stateOnPageThree, { type: 'range', range: 'today' })).toMatchObject({
      range: 'today',
      page: 1,
    })
    expect(taskLogListReducer(stateOnPageThree, { type: 'type', taskType: null })).toMatchObject({
      type: null,
      page: 1,
    })
    expect(
      taskLogListReducer(stateOnPageThree, { type: 'trigger', trigger: 'manual' }),
    ).toMatchObject({ trigger: 'manual', page: 1 })
    expect(
      taskLogListReducer(stateOnPageThree, { type: 'result', result: 'failed' }),
    ).toMatchObject({ result: 'failed', page: 1 })
    expect(taskLogListReducer(stateOnPageThree, { type: 'range', range: '30d' })).toBe(
      stateOnPageThree,
    )
    expect(taskLogListReducer(stateOnPageThree, { type: 'type', taskType: 'cleanup' })).toBe(
      stateOnPageThree,
    )
    expect(taskLogListReducer(stateOnPageThree, { type: 'trigger', trigger: 'startup' })).toBe(
      stateOnPageThree,
    )
    expect(taskLogListReducer(stateOnPageThree, { type: 'result', result: 'partial' })).toBe(
      stateOnPageThree,
    )
  })

  it('resets all filters to defaults but preserves page size', () => {
    expect(taskLogListReducer(stateOnPageThree, { type: 'resetFilters' })).toEqual({
      range: '7d',
      type: null,
      trigger: null,
      result: 'all',
      page: 1,
      pageSize: 50,
    })
  })

  it('normalizes page, ignores unsupported page sizes and clamps to available pages', () => {
    expect(taskLogListReducer(stateOnPageThree, { type: 'page', page: 0 })).toMatchObject({
      page: 1,
    })
    expect(taskLogListReducer(stateOnPageThree, { type: 'pageSize', pageSize: 20 })).toMatchObject({
      pageSize: 20,
      page: 1,
    })
    expect(taskLogListReducer(stateOnPageThree, { type: 'pageSize', pageSize: 37 })).toBe(
      stateOnPageThree,
    )
    expect(taskLogListReducer(stateOnPageThree, { type: 'pageSize', pageSize: 50 })).toBe(
      stateOnPageThree,
    )
    expect(
      taskLogListReducer(stateOnPageThree, { type: 'clampPage', total: 45, pageSize: 20 }),
    ).toMatchObject({ page: 3 })
    expect(
      taskLogListReducer(stateOnPageThree, { type: 'clampPage', total: 25, pageSize: 20 }),
    ).toMatchObject({ page: 2 })
    expect(
      taskLogListReducer(stateOnPageThree, { type: 'clampPage', total: 60, pageSize: 20 }),
    ).toBe(stateOnPageThree)
  })
})

describe('task log request params', () => {
  it('detects active filters and sends all combinable filters when selected', () => {
    expect(hasActiveTaskLogFilters(initialTaskLogListState)).toBe(false)
    expect(hasActiveTaskLogFilters({ ...initialTaskLogListState, range: 'today' })).toBe(true)
    expect(hasActiveTaskLogFilters({ ...initialTaskLogListState, type: 'cleanup' })).toBe(true)
    expect(hasActiveTaskLogFilters({ ...initialTaskLogListState, trigger: 'manual' })).toBe(true)
    expect(hasActiveTaskLogFilters({ ...initialTaskLogListState, result: 'no_work' })).toBe(true)

    expect(toTaskLogListParams(initialTaskLogListState)).toEqual({
      range: '7d',
      type: undefined,
      trigger: undefined,
      result: undefined,
      page: 1,
      pageSize: 20,
    })
    expect(toTaskLogListParams(stateOnPageThree)).toEqual({
      range: '30d',
      type: 'cleanup',
      trigger: 'startup',
      result: 'partial',
      page: 3,
      pageSize: 50,
    })
  })
})
