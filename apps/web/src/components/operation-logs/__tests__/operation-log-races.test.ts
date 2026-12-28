import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { OperationLogDetailDto, OperationLogListDto } from '@loom/contracts/operation-logs'
import { operationLogDetailQueryKey, operationLogListQueryKey } from '@/api'
import { selectOperationLogDetail } from '../operation-log-query'
import { makeOperationLogDetail } from './fixtures'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function listDto(ids: number[]): OperationLogListDto {
  return {
    logs: ids.map((id) => ({
      id,
      occurred_at: '2026-12-25T12:00:00.000Z',
      module: 'domains',
      action: 'update',
      result: 'success',
      reason_code: null,
      client_ip: null,
      device_type: null,
      browser: null,
      browser_version: null,
      os: null,
      os_version: null,
      object_id: id,
      object_name: `example-${id}.com`,
      changed_fields: ['name'],
      target_count: null,
    })),
    total: ids.length,
    page: 1,
    pageSize: 20,
    range: '7d',
    from: '2026-12-18T00:00:00.000Z',
    to: '2026-12-25T00:00:00.000Z',
  }
}

describe('operation log query races', () => {
  it('keeps the latest list filter result when an earlier request resolves later', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const paramsA = { range: '7d' as const, module: 'domains' as const, page: 1, pageSize: 20 }
    const paramsB = { range: '7d' as const, module: 'sites' as const, page: 1, pageSize: 20 }
    const requestA = deferred<OperationLogListDto>()
    const requestB = deferred<OperationLogListDto>()
    const queryFnA = vi.fn(() => requestA.promise)
    const queryFnB = vi.fn(() => requestB.promise)

    const observer = new QueryObserver<OperationLogListDto>(client, {
      queryKey: operationLogListQueryKey(paramsA),
      queryFn: queryFnA,
      staleTime: Infinity,
    })
    const unsubscribe = observer.subscribe(() => {})
    expect(queryFnA).toHaveBeenCalledTimes(1)

    // 用户切换到另一组筛选条件：观察者改用新的查询键和请求。
    observer.setOptions({
      queryKey: operationLogListQueryKey(paramsB),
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
      expect(client.getQueryData(operationLogListQueryKey(paramsA))).toEqual(stale)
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
    const oldRequest = deferred<OperationLogListDto>()
    const newRequest = deferred<OperationLogListDto>()
    const queryFnOld = vi.fn(() => oldRequest.promise)
    const queryFnNew = vi.fn(() => newRequest.promise)

    const observer = new QueryObserver<OperationLogListDto>(client, {
      queryKey: operationLogListQueryKey(params, beforeMidnight),
      queryFn: queryFnOld,
      staleTime: Infinity,
    })
    const unsubscribe = observer.subscribe(() => {})
    expect(queryFnOld).toHaveBeenCalledTimes(1)

    // 跨午夜：新查询键独立请求，旧请求仍在途。
    observer.setOptions({
      queryKey: operationLogListQueryKey(params, afterMidnight),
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
      expect(client.getQueryData(operationLogListQueryKey(params, beforeMidnight))).toEqual(stale)
    })
    expect(observer.getCurrentResult().data).toEqual(latest)
    expect(client.getQueryData(operationLogListQueryKey(params, afterMidnight))).toEqual(latest)
    expect(client.getQueryData(operationLogListQueryKey(params, sameDateNewZone))).toBeUndefined()
    unsubscribe()
    client.clear()
  })

  it('keeps same-date old-zone results isolated when switching the effective time zone', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const params = { range: '7d' as const, page: 1, pageSize: 20 }
    const zoneA = { localDate: '2026-12-25', timeZoneKey: 'iana:Asia/Shanghai' }
    const zoneB = { localDate: '2026-12-25', timeZoneKey: 'iana:UTC' }
    const requestA = deferred<OperationLogListDto>()
    const requestB = deferred<OperationLogListDto>()
    const observer = new QueryObserver<OperationLogListDto>(client, {
      queryKey: operationLogListQueryKey(params, zoneA),
      queryFn: () => requestA.promise,
      staleTime: Infinity,
    })
    const unsubscribe = observer.subscribe(() => {})

    observer.setOptions({
      queryKey: operationLogListQueryKey(params, zoneB),
      queryFn: () => requestB.promise,
      staleTime: Infinity,
    })
    const latest = listDto([9])
    requestB.resolve(latest)
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual(latest))
    const stale = listDto([8])
    requestA.resolve(stale)
    await vi.waitFor(() => {
      expect(client.getQueryData(operationLogListQueryKey(params, zoneA))).toEqual(stale)
    })
    expect(observer.getCurrentResult().data).toEqual(latest)
    expect(observer.getCurrentResult().data?.logs.map((log) => log.id)).toEqual([9])
    unsubscribe()
    client.clear()
  })

  it('never shows the previous log detail while a newly opened log is loading or completes late', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const detailOne = makeOperationLogDetail({ id: 1, object_name: 'first.example' })
    const detailTwo = makeOperationLogDetail({ id: 2, object_name: 'second.example' })
    const requestOne = deferred<OperationLogDetailDto>()
    const requestTwo = deferred<OperationLogDetailDto>()
    const queryFnOne = vi.fn(() => requestOne.promise)
    const queryFnTwo = vi.fn(() => requestTwo.promise)

    const observer = new QueryObserver<OperationLogDetailDto>(client, {
      queryKey: operationLogDetailQueryKey(1),
      queryFn: queryFnOne,
      staleTime: Infinity,
    })
    const unsubscribe = observer.subscribe(() => {})
    expect(queryFnOne).toHaveBeenCalledTimes(1)

    // 切换到另一条记录：在新详情返回前没有可用的 data，不能复用上一条。
    observer.setOptions({
      queryKey: operationLogDetailQueryKey(2),
      queryFn: queryFnTwo,
      staleTime: Infinity,
    })
    expect(observer.getCurrentResult().data).toBeUndefined()
    expect(selectOperationLogDetail(2, observer.getCurrentResult().data)).toBeUndefined()

    requestTwo.resolve(detailTwo)
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toEqual(detailTwo)
    })

    // 第一条详情迟到，不会串进当前编号为 2 的抽屉。
    requestOne.resolve(detailOne)
    await vi.waitFor(() => {
      expect(client.getQueryData(operationLogDetailQueryKey(1))).toEqual(detailOne)
    })
    expect(observer.getCurrentResult().data).toEqual(detailTwo)
    expect(selectOperationLogDetail(2, observer.getCurrentResult().data)).toEqual(detailTwo)
    expect(selectOperationLogDetail(2, detailOne)).toBeUndefined()

    // 关闭后重新打开另一条记录，仍只取第二条的缓存数据。
    unsubscribe()
    const reopened = new QueryObserver<OperationLogDetailDto>(client, {
      queryKey: operationLogDetailQueryKey(2),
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
    const key = operationLogListQueryKey(params)
    const previous = listDto([1])
    const fresh = listDto([1, 2])
    client.setQueryData(key, previous)

    const queryFn = vi.fn(() => Promise.resolve(fresh))
    const observer = new QueryObserver<OperationLogListDto>(client, {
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
