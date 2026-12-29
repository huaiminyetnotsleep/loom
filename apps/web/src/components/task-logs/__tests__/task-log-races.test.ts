import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { TaskLogDetailDto, TaskLogListDto } from '@loom/contracts/task-logs'
import { taskLogDetailQueryKey, taskLogListQueryKey } from '@/api'
import { selectTaskLogDetail } from '../task-log-query'
import { deferred, makeTaskLogDetail, makeTaskLogSummary } from './fixtures'

function listDto(ids: number[]): TaskLogListDto {
  return {
    logs: ids.map((id) => makeTaskLogSummary({ id })),
    total: ids.length,
    page: 1,
    pageSize: 20,
    range: '7d',
    from: '2026-12-18T12:00:00.000Z',
    to: '2026-12-25T12:00:00.000Z',
  }
}

describe('task log query races', () => {
  it('keeps the latest list filter result when an earlier request resolves later', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const paramsA = {
      range: '7d' as const,
      type: 'notification_tick' as const,
      page: 1,
      pageSize: 20,
    }
    const paramsB = { range: '7d' as const, type: 'cleanup' as const, page: 1, pageSize: 20 }
    const requestA = deferred<TaskLogListDto>()
    const requestB = deferred<TaskLogListDto>()
    const queryFnA = vi.fn(() => requestA.promise)
    const queryFnB = vi.fn(() => requestB.promise)
    const timeBasis = { localDate: '2026-12-25', timeZoneKey: 'iana:Asia/Shanghai' }

    const observer = new QueryObserver<TaskLogListDto>(client, {
      queryKey: taskLogListQueryKey(paramsA, timeBasis),
      queryFn: queryFnA,
      staleTime: Infinity,
    })
    const unsubscribe = observer.subscribe(() => {})
    expect(queryFnA).toHaveBeenCalledTimes(1)

    // 用户切换到另一组筛选条件：观察者改用新的查询键和请求。
    observer.setOptions({
      queryKey: taskLogListQueryKey(paramsB, timeBasis),
      queryFn: queryFnB,
      staleTime: Infinity,
    })
    expect(queryFnB).toHaveBeenCalledTimes(1)

    const latest = listDto([2, 22])
    requestB.resolve(latest)
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toEqual(latest)
    })

    // 旧条件请求迟到，只落在旧缓存键里，不覆盖当前条件的列表。
    const stale = listDto([1, 11])
    requestA.resolve(stale)
    await vi.waitFor(() => {
      expect(client.getQueryData(taskLogListQueryKey(paramsA, timeBasis))).toEqual(stale)
    })
    expect(observer.getCurrentResult().data).toEqual(latest)
    expect(observer.getCurrentResult().data?.logs.map((log) => log.id)).toEqual([2, 22])

    unsubscribe()
    client.clear()
  })

  it('isolates old local-date and time-zone in-flight responses from the active list result', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const params = { range: 'today' as const, page: 1, pageSize: 20 }
    const beforeMidnight = { localDate: '2026-12-25', timeZoneKey: 'iana:Asia/Shanghai' }
    const afterMidnight = { localDate: '2026-12-26', timeZoneKey: 'iana:Asia/Shanghai' }
    const sameDateNewZone = { localDate: '2026-12-25', timeZoneKey: 'iana:UTC' }
    const oldRequest = deferred<TaskLogListDto>()
    const newRequest = deferred<TaskLogListDto>()
    const queryFnOld = vi.fn(() => oldRequest.promise)
    const queryFnNew = vi.fn(() => newRequest.promise)

    const observer = new QueryObserver<TaskLogListDto>(client, {
      queryKey: taskLogListQueryKey(params, beforeMidnight),
      queryFn: queryFnOld,
      staleTime: Infinity,
    })
    const unsubscribe = observer.subscribe(() => {})
    expect(queryFnOld).toHaveBeenCalledTimes(1)

    // 跨午夜：新查询键独立请求，旧请求仍在途。
    observer.setOptions({
      queryKey: taskLogListQueryKey(params, afterMidnight),
      queryFn: queryFnNew,
      staleTime: Infinity,
    })
    expect(observer.getCurrentResult().data).toBeUndefined()
    expect(queryFnNew).toHaveBeenCalledTimes(1)

    const latest = listDto([2, 22])
    newRequest.resolve(latest)
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toEqual(latest)
    })

    // 旧日期响应迟到，只写入旧键缓存，不会覆盖当前日期的列表。
    const stale = listDto([1, 11])
    oldRequest.resolve(stale)
    await vi.waitFor(() => {
      expect(client.getQueryData(taskLogListQueryKey(params, beforeMidnight))).toEqual(stale)
    })
    expect(observer.getCurrentResult().data).toEqual(latest)
    expect(client.getQueryData(taskLogListQueryKey(params, afterMidnight))).toEqual(latest)
    expect(client.getQueryData(taskLogListQueryKey(params, sameDateNewZone))).toBeUndefined()
    unsubscribe()
    client.clear()
  })

  it('keeps same-date old-zone results isolated when switching the effective time zone', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const params = { range: '7d' as const, page: 1, pageSize: 20 }
    const zoneA = { localDate: '2026-12-25', timeZoneKey: 'iana:Asia/Shanghai' }
    const zoneB = { localDate: '2026-12-25', timeZoneKey: 'iana:UTC' }
    const requestA = deferred<TaskLogListDto>()
    const requestB = deferred<TaskLogListDto>()
    const observer = new QueryObserver<TaskLogListDto>(client, {
      queryKey: taskLogListQueryKey(params, zoneA),
      queryFn: () => requestA.promise,
      staleTime: Infinity,
    })
    const unsubscribe = observer.subscribe(() => {})

    observer.setOptions({
      queryKey: taskLogListQueryKey(params, zoneB),
      queryFn: () => requestB.promise,
      staleTime: Infinity,
    })
    const latest = listDto([9])
    requestB.resolve(latest)
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual(latest))
    const stale = listDto([8])
    requestA.resolve(stale)
    await vi.waitFor(() => {
      expect(client.getQueryData(taskLogListQueryKey(params, zoneA))).toEqual(stale)
    })
    expect(observer.getCurrentResult().data).toEqual(latest)
    expect(observer.getCurrentResult().data?.logs.map((log) => log.id)).toEqual([9])
    unsubscribe()
    client.clear()
  })

  it('never shows the previous task detail while a newly opened log is loading or completes late', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const detailOne = makeTaskLogDetail({ id: 1 })
    const detailTwo = makeTaskLogDetail({ id: 2 })
    const requestOne = deferred<TaskLogDetailDto>()
    const requestTwo = deferred<TaskLogDetailDto>()
    const queryFnOne = vi.fn(() => requestOne.promise)
    const queryFnTwo = vi.fn(() => requestTwo.promise)

    const observer = new QueryObserver<TaskLogDetailDto>(client, {
      queryKey: taskLogDetailQueryKey(1),
      queryFn: queryFnOne,
      staleTime: Infinity,
    })
    const unsubscribe = observer.subscribe(() => {})
    expect(queryFnOne).toHaveBeenCalledTimes(1)

    // 切换到另一条记录：在新详情返回前没有可用的 data，不能复用上一条。
    observer.setOptions({
      queryKey: taskLogDetailQueryKey(2),
      queryFn: queryFnTwo,
      staleTime: Infinity,
    })
    expect(observer.getCurrentResult().data).toBeUndefined()
    expect(selectTaskLogDetail(2, observer.getCurrentResult().data)).toBeUndefined()

    requestTwo.resolve(detailTwo)
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toEqual(detailTwo)
    })

    // 第一条详情迟到，不会串进当前编号为 2 的抽屉。
    requestOne.resolve(detailOne)
    await vi.waitFor(() => {
      expect(client.getQueryData(taskLogDetailQueryKey(1))).toEqual(detailOne)
    })
    expect(observer.getCurrentResult().data).toEqual(detailTwo)
    expect(selectTaskLogDetail(2, observer.getCurrentResult().data)).toEqual(detailTwo)
    expect(selectTaskLogDetail(2, detailOne)).toBeUndefined()

    // 关闭后重新打开另一条记录，仍只取第二条的缓存数据。
    unsubscribe()
    const reopened = new QueryObserver<TaskLogDetailDto>(client, {
      queryKey: taskLogDetailQueryKey(2),
      queryFn: queryFnTwo,
      staleTime: Infinity,
    })
    const stop = reopened.subscribe(() => {})
    expect(reopened.getCurrentResult().data).toEqual(detailTwo)
    stop()
    client.clear()
  })

  it('refetches a previously cached list with default staleTime when returning to the page', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const params = { range: '7d' as const, page: 1, pageSize: 20 }
    const timeBasis = { localDate: '2026-12-25', timeZoneKey: 'iana:Asia/Shanghai' }
    const key = taskLogListQueryKey(params, timeBasis)
    const previous = listDto([1])
    const fresh = listDto([1, 2])
    client.setQueryData(key, previous)

    const queryFn = vi.fn(() => Promise.resolve(fresh))
    const observer = new QueryObserver<TaskLogListDto>(client, {
      queryKey: key,
      queryFn,
    })
    const unsubscribe = observer.subscribe(() => {})
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toEqual(fresh)
    })
    unsubscribe()
    client.clear()
  })
})
