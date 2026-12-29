import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/client'
import { makeTaskLogDetail } from './fixtures'
import {
  advanceTaskLogDetailSession,
  isTaskLogDetailSessionDataFresh,
  isTaskLogDetailSessionErrorFresh,
  isTaskLogUnavailableError,
  selectTaskLogDetail,
  shouldRetryTaskLogDetail,
} from '../task-log-query'

describe('task log detail retry and availability', () => {
  it('stops automatic retries after three attempts and never retries 4xx errors', () => {
    const serverError = new ApiError(500, 'internal_error')
    const networkError = new TypeError('Failed to fetch')
    expect(shouldRetryTaskLogDetail(0, networkError)).toBe(true)
    expect(shouldRetryTaskLogDetail(2, serverError)).toBe(true)
    expect(shouldRetryTaskLogDetail(3, serverError)).toBe(false)
    expect(shouldRetryTaskLogDetail(0, new ApiError(404, 'not_found'))).toBe(false)
    expect(shouldRetryTaskLogDetail(0, new ApiError(400, 'invalid_id'))).toBe(false)
    expect(shouldRetryTaskLogDetail(0, new ApiError(401, 'unauthorized'))).toBe(false)
  })

  it('recognizes 404 and invalid id as unavailable without treating 500 as unavailable', () => {
    expect(isTaskLogUnavailableError(new ApiError(404, 'not_found'))).toBe(true)
    expect(isTaskLogUnavailableError(new ApiError(400, 'invalid_id'))).toBe(true)
    expect(isTaskLogUnavailableError(new ApiError(500, 'internal_error'))).toBe(false)
    expect(isTaskLogUnavailableError(new TypeError('Failed to fetch'))).toBe(false)
    expect(isTaskLogUnavailableError(null)).toBe(false)
  })

  it('selects only detail data with the matching id', () => {
    const detail = makeTaskLogDetail({ id: 501 })
    expect(selectTaskLogDetail(501, detail)).toBe(detail)
    expect(selectTaskLogDetail(502, detail)).toBeUndefined()
    expect(selectTaskLogDetail(null, detail)).toBeUndefined()
    expect(selectTaskLogDetail(501, undefined)).toBeUndefined()
  })
})

describe('task log detail session freshness', () => {
  it('hides old data and old errors after closing/reopening or switching ids until a new write arrives', () => {
    let session = advanceTaskLogDetailSession(null, 501, true, 3, 2)
    expect(session).toEqual({
      id: 501,
      open: true,
      baselineDataUpdateCount: 3,
      baselineErrorUpdateCount: 2,
    })
    expect(isTaskLogDetailSessionDataFresh(session, 501, 3)).toBe(false)
    expect(isTaskLogDetailSessionDataFresh(session, 501, 4)).toBe(true)
    expect(isTaskLogDetailSessionErrorFresh(session, 501, 2)).toBe(false)
    expect(isTaskLogDetailSessionErrorFresh(session, 501, 3)).toBe(true)

    // 关闭保留会话，退出动画期间最后一次数据仍可按基线判定。
    session = advanceTaskLogDetailSession(session, 501, false, 4, 3)
    expect(session.open).toBe(false)
    expect(isTaskLogDetailSessionDataFresh(session, 501, 4)).toBe(true)
    expect(isTaskLogDetailSessionErrorFresh(session, 501, 3)).toBe(true)

    // 重开：当时已有的成功与错误写入次数都成为基线。
    session = advanceTaskLogDetailSession(session, 501, true, 4, 3)
    expect(session).toEqual({
      id: 501,
      open: true,
      baselineDataUpdateCount: 4,
      baselineErrorUpdateCount: 3,
    })
    expect(isTaskLogDetailSessionDataFresh(session, 501, 4)).toBe(false)
    expect(isTaskLogDetailSessionErrorFresh(session, 501, 3)).toBe(false)
    expect(isTaskLogDetailSessionDataFresh(session, 501, 5)).toBe(true)
    expect(isTaskLogDetailSessionErrorFresh(session, 501, 4)).toBe(true)

    // A -> B 切换为 B 建新基线，A 的计数不会串入 B。
    session = advanceTaskLogDetailSession(session, 601, true, 8, 6)
    expect(session).toEqual({
      id: 601,
      open: true,
      baselineDataUpdateCount: 8,
      baselineErrorUpdateCount: 6,
    })
    expect(isTaskLogDetailSessionDataFresh(session, 601, 8)).toBe(false)
    expect(isTaskLogDetailSessionErrorFresh(session, 601, 6)).toBe(false)
    expect(isTaskLogDetailSessionDataFresh(session, 601, 9)).toBe(true)
    expect(isTaskLogDetailSessionErrorFresh(session, 601, 7)).toBe(true)
    expect(isTaskLogDetailSessionDataFresh(session, 501, 9)).toBe(false)
    expect(isTaskLogDetailSessionErrorFresh(session, 501, 7)).toBe(false)

    // 同一打开的重复渲染（StrictMode / 重渲染）不重置基线。
    expect(advanceTaskLogDetailSession(session, 601, true, 8, 6)).toBe(session)
  })
})
