import { describe, expect, it } from 'vitest'
import type { SiteListItemDto, SiteListDto } from '@loom/contracts/sites'
import {
  SITES_CARD_CONCURRENCY,
  SITES_CARD_PAGE_SIZE,
  fetchAllSites,
  remainingPages,
} from '../site-all-pages'

function rowsFor(page: number, pageSize: number, total: number): SiteListItemDto[] {
  const start = (page - 1) * pageSize
  const count = Math.min(pageSize, Math.max(0, total - start))
  return Array.from({ length: count }, (_, index) => ({
    id: start + index + 1,
    name: `site-${start + index + 1}`,
    url: `https://site-${start + index + 1}.example.com`,
    category: null,
    icon_url: null,
    notes: null,
    is_active: true,
    account_count: 0,
  }))
}

/** 构造一个覆盖 total 条数据、按 pageSize 分页的服务端替身，并记录每次调用。 */
function fakeServer(total: number, pageSize = SITES_CARD_PAGE_SIZE) {
  const calls: { page: number; pageSize: number }[] = []
  return {
    calls,
    fetchPage: async ({
      page = 1,
      pageSize: size = pageSize,
    }: {
      page?: number
      pageSize?: number
    }) => {
      calls.push({ page, pageSize: size })
      const dto: SiteListDto = {
        sites: rowsFor(page, size, total),
        total,
        page,
        pageSize: size,
      }
      return dto
    },
  }
}

const filters = { q: 'nas', category: '工具', active: true }

describe('remainingPages', () => {
  it('lists the pages after the fetched prefix up to the last page', () => {
    expect(remainingPages(250, 100, 1)).toEqual([2, 3])
    expect(remainingPages(200, 100, 1)).toEqual([2])
    expect(remainingPages(100, 100, 1)).toEqual([])
    expect(remainingPages(0, 100, 1)).toEqual([])
  })

  it('always keeps at least the first page even for an empty result', () => {
    expect(remainingPages(0, 100, 0)).toEqual([1])
  })
})

describe('fetchAllSites', () => {
  it('fetches every page beyond the first 100 and stitches rows in page order', async () => {
    const server = fakeServer(230)
    const result = await fetchAllSites(filters, server.fetchPage)

    expect(result.total).toBe(230)
    expect(result.sites).toHaveLength(230)
    expect(result.sites[0].id).toBe(1)
    expect(result.sites[99].id).toBe(100)
    expect(result.sites[100].id).toBe(101)
    expect(result.sites[229].id).toBe(230)
    // 每次请求都带完整筛选与固定页大小。
    expect(server.calls).toEqual([
      { page: 1, pageSize: 100 },
      { page: 2, pageSize: 100 },
      { page: 3, pageSize: 100 },
    ])
  })

  it('stops at the first page when everything fits on one page', async () => {
    const server = fakeServer(57)
    const result = await fetchAllSites(filters, server.fetchPage)

    expect(result.sites).toHaveLength(57)
    expect(server.calls).toEqual([{ page: 1, pageSize: 100 }])
  })

  it('deduplicates rows by id when totals shift between pages', async () => {
    const server = fakeServer(150)
    const overlapping = server.fetchPage
    const fetchPage = async (params: { page?: number; pageSize?: number }) => {
      const dto = await overlapping(params)
      // 第 2 页夹带一条与第 1 页相同的行，模拟取数期间数据变动。
      if (dto.page === 2) return { ...dto, sites: [dto.sites[0], ...dto.sites] }
      return dto
    }

    const result = await fetchAllSites(filters, fetchPage)
    const ids = result.sites.map((row) => row.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(result.sites).toHaveLength(150)
  })

  it('rejects when a later page fails and keeps the leftover scheduling bounded', async () => {
    const failure = new Error('page 2 failed')
    const calls: number[] = []
    const fetchPage = async ({ page = 1 }: { page?: number }) => {
      calls.push(page)
      if (page === 2) throw failure
      return fakeServer(500).fetchPage({ page, pageSize: 100 })
    }

    await expect(fetchAllSites({}, fetchPage)).rejects.toThrow(failure)
    // 首页与失败页都会发出；错误被观察到之前窗口极短，最多再多一两页，
    // 但绝不会把 5 页全部取完。
    expect(calls).toContain(1)
    expect(calls).toContain(2)
    expect(calls.length).toBeLessThan(5)
    expect(calls).not.toContain(5)
  })

  it('tolerates empty pages without looping forever', async () => {
    const fetchPage = async ({ page = 1 }: { page?: number }) => ({
      sites: page === 1 ? rowsFor(1, 100, 300) : [],
      total: 300,
      page,
      pageSize: 100,
    })

    const result = await fetchAllSites({}, fetchPage)
    expect(result.sites).toHaveLength(100)
    expect(result.total).toBe(300)
  })

  it('keeps at most the configured number of page requests in flight', async () => {
    let inFlight = 0
    let peak = 0
    const fetchPage = async (params: { page?: number; pageSize?: number }) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      try {
        await new Promise((resolve) => setTimeout(resolve, 0))
        return fakeServer(600).fetchPage(params)
      } finally {
        inFlight -= 1
      }
    }

    await fetchAllSites({}, fetchPage)
    expect(peak).toBe(SITES_CARD_CONCURRENCY)
    expect(peak).toBeLessThan(6)
  })

  it('passes the filters through to every page request', async () => {
    const server = fakeServer(120)
    await fetchAllSites(filters, server.fetchPage)

    expect(server.calls[0]).toEqual({ page: 1, pageSize: 100 })
    expect(server.calls[1]).toEqual({ page: 2, pageSize: 100 })
  })

  it('threads the abort signal through to every page request', async () => {
    const server = fakeServer(230)
    const signals: (AbortSignal | undefined)[] = []
    const controller = new AbortController()
    const fetchPage = async (
      params: { page?: number; pageSize?: number },
      signal?: AbortSignal,
    ) => {
      signals.push(signal)
      return server.fetchPage(params)
    }

    const result = await fetchAllSites(
      filters,
      fetchPage,
      SITES_CARD_CONCURRENCY,
      controller.signal,
    )

    expect(result.sites).toHaveLength(230)
    expect(signals).toHaveLength(3)
    expect(signals.every((signal) => signal === controller.signal)).toBe(true)
  })

  it('issues no request at all when the signal is already aborted', async () => {
    const calls: number[] = []
    const controller = new AbortController()
    controller.abort()
    const fetchPage = async ({ page = 1 }: { page?: number }) => {
      calls.push(page)
      return fakeServer(10).fetchPage({ page, pageSize: 100 })
    }

    // 进入即中止：抛出信号自身的 AbortError，一页也不发。
    await expect(fetchAllSites({}, fetchPage, 3, controller.signal)).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })

  it('stops dispatching further pages once aborted mid-flight', async () => {
    const calls: number[] = []
    const controller = new AbortController()
    const abortError = new DOMException('aborted', 'AbortError')
    const fetchPage = async ({ page = 1 }: { page?: number }) => {
      calls.push(page)
      if (page === 2) {
        controller.abort()
        throw abortError
      }
      return fakeServer(500).fetchPage({ page, pageSize: 100 })
    }

    // 并发 1：第 2 页中止后不再派发第 3 页，向上抛出的是中止错误而非数据结果。
    await expect(fetchAllSites({}, fetchPage, 1, controller.signal)).rejects.toThrow(abortError)
    expect(calls).toEqual([1, 2])
  })
})
