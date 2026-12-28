import type {
  OperationLogAction,
  OperationLogDetailDto,
  OperationLogListDto,
  OperationLogModule,
  OperationLogRange,
  OperationLogResult,
} from '@loom/contracts/operation-logs'
import { request } from './client'
import { buildSearchParams } from './query'

/** 操作日志列表查询参数；未提供或为空的字段不会写入 URL。 */
export interface OperationLogListParams {
  range?: OperationLogRange
  result?: OperationLogResult
  module?: OperationLogModule
  action?: OperationLogAction
  q?: string
  page?: number
  pageSize?: number
}

/**
 * 列表查询所在的系统时区与当地日期作用域：只用于隔离客户端缓存与请求，
 * 不发送给服务端（today 的日界由服务端按系统时区计算并随响应返回快照）。
 */
export interface OperationLogListTimeBasis {
  localDate: string
  timeZoneKey: string
}

/** 操作日志列表与详情的缓存键前缀；退出登录/会话过期时由 queryClient.clear() 一并清空。 */
export const operationLogsQueryKey = ['operation-logs'] as const

/**
 * 带条件与时间基准的列表查询键：同一组参数在不同系统当地日期或生效时区下
 * 使用不同缓存，旧日期/旧时区的在途响应不会混入当前列表。
 */
export const operationLogListQueryKey = (
  params: OperationLogListParams,
  timeBasis: OperationLogListTimeBasis | null = null,
) => [...operationLogsQueryKey, 'list', params, timeBasis] as const

/** 单条详情查询键；与列表前缀共享，切换对象时 React Query 不会复用上一条详情。 */
export const operationLogDetailQueryKey = (id: number) =>
  [...operationLogsQueryKey, 'detail', id] as const

/** 构造列表查询串：跳过空值，字符串去首尾空格；数字保留（含 0）。 */
export function buildOperationLogListSearchParams(params: OperationLogListParams): URLSearchParams {
  return buildSearchParams({
    range: params.range,
    result: params.result,
    module: params.module,
    action: params.action,
    q: params.q,
    page: params.page,
    pageSize: params.pageSize,
  })
}

/** 获取操作日志列表；服务端默认最近 7 天、第 1 页、每页 20 条、时间倒序。 */
export const listOperationLogs = (params: OperationLogListParams = {}) => {
  const search = buildOperationLogListSearchParams(params).toString()
  return request<OperationLogListDto>(
    search ? `/api/operation-logs?${search}` : '/api/operation-logs',
  )
}

/** 按需获取单条操作日志详情（含完整目标快照）；记录不存在或超出保留期时服务端返回 404。 */
export const getOperationLog = (id: number) =>
  request<OperationLogDetailDto>(`/api/operation-logs/${id}`)
