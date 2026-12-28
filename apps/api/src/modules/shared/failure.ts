import type { ServiceIssues } from './service-result.js'

export type ServiceErrorStatus = 400 | 404 | 409 | 500

/**
 * 生成把服务层错误映射为 HTTP 响应的处理器。
 * 各模块只提供自己的错误码→状态表，响应体（error/details）的构造只维护一处。
 */
export function createFailure<E extends string>(errorStatus: Record<E, ServiceErrorStatus>) {
  return (result: { error: E; issues?: ServiceIssues[] }) => {
    const body: Record<string, unknown> = { error: result.error }
    if (result.issues) body.details = result.issues
    return Response.json(body, { status: errorStatus[result.error] })
  }
}
