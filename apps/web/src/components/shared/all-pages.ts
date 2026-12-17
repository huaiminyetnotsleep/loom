/**
 * 列表页整表加载的通用实现：先取第一页拿到筛选后的总数，再限制并发地补齐
 * 其余页，按行键去重、支持中止。站点卡片视图与账号表单候选共用这一套机制，
 * 各模块只提供自己的单页大小、并发上限与行提取方式。
 */

/** 以首页响应的 total/pageSize 为准，列出还需要请求的页码。 */
export function remainingPages(total: number, pageSize: number, fetchedPages: number): number[] {
  const lastPage = Math.max(1, Math.ceil(total / pageSize))
  const pages: number[] = []
  for (let page = fetchedPages + 1; page <= lastPage; page += 1) pages.push(page)
  return pages
}

/**
 * 限制并发地按顺序收集每个条目的结果：结果数组保持输入顺序，
 * 任一请求失败后不再派发新请求，在途请求照常完成（异常就地消化），
 * 最终把第一个错误抛给调用方，避免吞错或未处理的 Promise 拒绝。
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  let firstError: unknown

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      try {
        results[index] = await worker(items[index])
      } catch (error) {
        if (firstError === undefined) firstError = error
        // 观察到失败后不再派发新请求；错误被捕获前的极短窗口内可能已发出少量
        // 下一批请求，但并发始终有界，在途请求各自完成（异常就地消化）。
        next = items.length
      }
    }
  })

  // 每个协程的拒绝都已在上方就地捕获，这里的 catch 只是兜底守住 Promise.all。
  await Promise.all(runners.map((runner) => runner.catch(() => {})))
  if (firstError !== undefined) throw firstError
  return results
}

/** 严格模式下列表分页元数据或行完整性不一致时抛出的错误。 */
export class AllPagesIntegrityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AllPagesIntegrityError'
  }
}

export interface AllPagesStrictOptions {
  /** 调用方请求时使用的页大小；每页响应的 pageSize 必须等于它。 */
  pageSize: number
}

/** 严格模式下核对一页响应并返回其总数。 */
function assertStrictPage<Page extends { total: number; pageSize: number; page?: number }>(
  page: number,
  dto: Page,
  rowCount: number,
  expected: { total: number | null; pageSize: number },
): number {
  if (dto.page !== page) {
    throw new AllPagesIntegrityError(
      `第 ${page} 页响应的页码不一致（预期 ${page}，收到 ${String(dto.page)}）`,
    )
  }
  if (dto.pageSize !== expected.pageSize) {
    throw new AllPagesIntegrityError(
      `第 ${page} 页响应的每页条数不一致（预期 ${expected.pageSize}，收到 ${String(dto.pageSize)}）`,
    )
  }
  if (!Number.isSafeInteger(dto.total) || dto.total < 0) {
    throw new AllPagesIntegrityError(`第 ${page} 页响应的总数无效（收到 ${String(dto.total)}）`)
  }
  if (expected.total !== null && dto.total !== expected.total) {
    throw new AllPagesIntegrityError(
      `第 ${page} 页响应的总数与首页不一致（预期 ${expected.total}，收到 ${dto.total}）`,
    )
  }
  const start = (page - 1) * expected.pageSize
  const expectedRows = start >= dto.total ? 0 : Math.min(expected.pageSize, dto.total - start)
  if (rowCount !== expectedRows) {
    throw new AllPagesIntegrityError(
      `第 ${page} 页响应行数与总数不一致（预期 ${expectedRows}，收到 ${rowCount}）`,
    )
  }
  return dto.total
}

export interface AllPagesOptions<
  Row,
  Page extends { total: number; pageSize: number; page?: number },
> {
  /** 取指定页码的单页响应（筛选条件与页大小由调用方在闭包里带上；第一页即页码 1）。 */
  fetchPage: (page: number, signal?: AbortSignal) => Promise<Page>
  /** 从单页响应里取出本页的行（各模块的行字段名不同）。 */
  pageRows: (page: Page) => readonly Row[]
  /** 行去重的键：总数在请求间变化时不会出现重复行（如记录 id）。 */
  rowKey: (row: Row) => number
  /** 同时在途的补页请求上限。 */
  concurrency: number
  /**
   * 严格模式（默认关闭）：核对每页的页号、pageSize、total 与预期行数，并要求聚合后
   * 按 rowKey 无重复、去重行数与首页 total 一致；任何不一致都抛出 AllPagesIntegrityError，
   * 不返回不完整结果。缺省时保持原有宽松行为（按 rowKey 去重并容忍缺行）。
   */
  strict?: AllPagesStrictOptions
}

/** 整表加载的结果：去重后的全部行（按页码顺序）与首页响应给出的总数。 */
export interface AllPagesResult<Row> {
  rows: Row[]
  total: number
}

/**
 * 取齐当前筛选下的全部行：先取第一页拿到 total，再以调用方给定的页大小并发
 * 补齐其余页；按 rowKey 去重，空页只贡献 0 行，页码列表以首页 total 为上界，
 * 不会形成无限请求。任何一页失败都向上抛出，由调用方展示可重试错误而不是
 * 伪装成完整结果。
 *
 * `signal` 为 TanStack Query 的取消信号：原样透传给每一页请求（支持取消的
 * 请求函数随之中止；不支持的单页请求由 Query 丢弃其迟到结果），已中止后不再
 * 派发任何后续页，并以 AbortError 向上结束（由 Query 识别为取消，不进入
 * 用户可见的错误态）。
 */
export async function fetchAllPages<
  Row,
  Page extends { total: number; pageSize: number; page?: number },
>(options: AllPagesOptions<Row, Page>, signal?: AbortSignal): Promise<AllPagesResult<Row>> {
  // 进入时已中止（查询在排队期间被取消）则直接抛出，不发出任何请求。
  signal?.throwIfAborted()
  const strict = options.strict
  if (strict && (!Number.isSafeInteger(strict.pageSize) || strict.pageSize <= 0)) {
    throw new AllPagesIntegrityError(`页大小无效（收到 ${String(strict.pageSize)}）`)
  }

  const first = await options.fetchPage(1, signal)
  const firstRows = options.pageRows(first)
  if (strict) {
    assertStrictPage(1, first, firstRows.length, { total: null, pageSize: strict.pageSize })
  }

  const collected = new Map<number, Row>()
  const collect = (rows: readonly Row[]) => {
    for (const row of rows) {
      const key = options.rowKey(row)
      if (strict && collected.has(key)) {
        throw new AllPagesIntegrityError(`列表中出现了重复的记录编号 ${key}`)
      }
      collected.set(key, row)
    }
  }
  collect(firstRows)

  const pages = remainingPages(first.total, first.pageSize, 1)
  const rest = await mapWithConcurrency(pages, options.concurrency, async (page) => {
    // 中止后停止调度后续页：中止信号就地转成异常，走与页失败相同的收尾路径。
    signal?.throwIfAborted()
    const dto = await options.fetchPage(page, signal)
    if (strict) {
      assertStrictPage(page, dto, options.pageRows(dto).length, {
        total: first.total,
        pageSize: strict.pageSize,
      })
    }
    return dto
  })
  for (const pageDto of rest) collect(options.pageRows(pageDto))

  if (strict && collected.size !== first.total) {
    throw new AllPagesIntegrityError(
      `聚合后的记录数与总数不一致（预期 ${first.total}，收到 ${collected.size}）`,
    )
  }

  return { rows: [...collected.values()], total: first.total }
}
