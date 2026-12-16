import { describe, expect, it } from 'vitest'
import { fetchAllPages, remainingPages } from '../all-pages'

/** 测试用的单页响应：行就是编号本身，便于断言拼接与去重。 */
interface FakePage {
  rows: number[]
  total: number
  page: number
  pageSize: number
}

function fakeServer(total: number, pageSize = 100) {
  const calls: { page: number; pageSize: number }[] = []
  return {
    calls,
    fetchPage: async (page: number, pageSizeOverride?: number): Promise<FakePage> => {
      const size = pageSizeOverride ?? pageSize
      calls.push({ page, pageSize: size })
      const start = (page - 1) * size
      const count = Math.min(size, Math.max(0, total - start))
      return {
        rows: Array.from({ length: count }, (_, index) => start + index + 1),
        total,
        page,
        pageSize: size,
      }
    },
  }
}

function options(server: ReturnType<typeof fakeServer>, concurrency = 3) {
  return {
    concurrency,
    fetchPage: (page: number, signal?: AbortSignal) => {
      void signal
      return server.fetchPage(page)
    },
    pageRows: (page: FakePage) => page.rows,
    rowKey: (row: number) => row,
  }
}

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

describe('fetchAllPages', () => {
  it('fetches every page beyond the first and stitches rows in page order', async () => {
    const server = fakeServer(230)
    const result = await fetchAllPages(options(server))

    expect(result.total).toBe(230)
    expect(result.rows).toHaveLength(230)
    expect(result.rows[0]).toBe(1)
    expect(result.rows[99]).toBe(100)
    expect(result.rows[100]).toBe(101)
    expect(result.rows[229]).toBe(230)
    // 每次请求都以首页给出的页大小补齐。
    expect(server.calls).toEqual([
      { page: 1, pageSize: 100 },
      { page: 2, pageSize: 100 },
      { page: 3, pageSize: 100 },
    ])
  })

  it('stops at the first page when everything fits on one page', async () => {
    const server = fakeServer(57)
    const result = await fetchAllPages(options(server))

    expect(result.rows).toHaveLength(57)
    expect(server.calls).toEqual([{ page: 1, pageSize: 100 }])
  })

  it('deduplicates rows by the caller’s key when totals shift between pages', async () => {
    const server = fakeServer(150)
    const fetchPage = async (page: number) => {
      const dto = await server.fetchPage(page)
      // 第 2 页夹带一条与第 1 页相同的行，模拟取数期间数据变动。
      if (page === 2) return { ...dto, rows: [dto.rows[0], ...dto.rows] }
      return dto
    }

    const result = await fetchAllPages({
      ...options(server),
      fetchPage: (page) => fetchPage(page),
    })
    expect(new Set(result.rows).size).toBe(result.rows.length)
    expect(result.rows).toHaveLength(150)
  })

  it('rejects when a later page fails and keeps the leftover scheduling bounded', async () => {
    const failure = new Error('page 2 failed')
    const calls: number[] = []
    const fetchPage = async (page: number) => {
      calls.push(page)
      if (page === 2) throw failure
      return fakeServer(500).fetchPage(page)
    }

    await expect(
      fetchAllPages({
        concurrency: 3,
        fetchPage: (page) => fetchPage(page),
        pageRows: (page) => page.rows,
        rowKey: (row) => row,
      }),
    ).rejects.toThrow(failure)
    // 首页与失败页都会发出；错误被观察到之前窗口极短，最多再多一两页，
    // 但绝不会把 5 页全部取完。
    expect(calls).toContain(1)
    expect(calls).toContain(2)
    expect(calls.length).toBeLessThan(5)
    expect(calls).not.toContain(5)
  })

  it('tolerates empty pages without looping forever', async () => {
    const fetchPage = async (page: number): Promise<FakePage> => ({
      rows: page === 1 ? Array.from({ length: 100 }, (_, index) => index + 1) : [],
      total: 300,
      page,
      pageSize: 100,
    })

    const result = await fetchAllPages({
      concurrency: 3,
      fetchPage: (page) => fetchPage(page),
      pageRows: (page) => page.rows,
      rowKey: (row) => row,
    })
    expect(result.rows).toHaveLength(100)
    expect(result.total).toBe(300)
  })

  it('keeps at most the configured number of page requests in flight', async () => {
    let inFlight = 0
    let peak = 0
    const fetchPage = async (page: number): Promise<FakePage> => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      try {
        await new Promise((resolve) => setTimeout(resolve, 0))
        return fakeServer(600).fetchPage(page)
      } finally {
        inFlight -= 1
      }
    }

    await fetchAllPages({
      concurrency: 3,
      fetchPage: (page) => fetchPage(page),
      pageRows: (page) => page.rows,
      rowKey: (row) => row,
    })
    expect(peak).toBe(3)
    expect(peak).toBeLessThan(6)
  })

  it('threads the abort signal through to the first and remaining page requests', async () => {
    const server = fakeServer(230)
    const signals: (AbortSignal | undefined)[] = []
    const controller = new AbortController()

    const result = await fetchAllPages(
      {
        concurrency: 3,
        fetchPage: (page, signal) => {
          signals.push(signal)
          return server.fetchPage(page)
        },
        pageRows: (page) => page.rows,
        rowKey: (row) => row,
      },
      controller.signal,
    )

    expect(result.rows).toHaveLength(230)
    expect(signals).toHaveLength(3)
    expect(signals.every((signal) => signal === controller.signal)).toBe(true)
  })

  it('issues no request at all when the signal is already aborted', async () => {
    const calls: number[] = []
    const controller = new AbortController()
    controller.abort()
    const fetchPage = async (page: number) => {
      calls.push(page)
      return fakeServer(10).fetchPage(page)
    }

    // 进入即中止：抛出信号自身的 AbortError，一页也不发。
    await expect(
      fetchAllPages(
        {
          concurrency: 3,
          fetchPage: (page) => fetchPage(page),
          pageRows: (page) => page.rows,
          rowKey: (row) => row,
        },
        controller.signal,
      ),
    ).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })

  it('stops dispatching further pages once aborted mid-flight', async () => {
    const calls: number[] = []
    const controller = new AbortController()
    const abortError = new DOMException('aborted', 'AbortError')
    const fetchPage = async (page: number) => {
      calls.push(page)
      if (page === 2) {
        controller.abort()
        throw abortError
      }
      return fakeServer(500).fetchPage(page)
    }

    // 并发 1：第 2 页中止后不再派发第 3 页，向上抛出的是中止错误而非数据结果。
    await expect(
      fetchAllPages(
        {
          concurrency: 1,
          fetchPage: (page) => fetchPage(page),
          pageRows: (page) => page.rows,
          rowKey: (row) => row,
        },
        controller.signal,
      ),
    ).rejects.toThrow(abortError)
    expect(calls).toEqual([1, 2])
  })
})
