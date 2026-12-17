import { describe, expect, it, vi } from 'vitest'
import type { DomainImpactEntry } from '../domain-account-impact'
import { createImpactSaveFlow } from '../impact-save-flow'

/** 可控 promise：手动决定检查何时返回。 */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const impact: DomainImpactEntry = {
  domainId: 10,
  domainName: 'alpha.example.com',
  registrarAccount: { id: 1, name: '工作号', identifier: 'work@example.com' },
  dnsAccount: null,
}

function makeCallbacks(check: (payload: number) => Promise<DomainImpactEntry[]>) {
  return {
    check: vi.fn(check),
    save: vi.fn(),
    onCheckingChange: vi.fn(),
    onConfirmNeeded: vi.fn(),
    onConfirmClosed: vi.fn(),
    onCheckFailed: vi.fn(),
  }
}

describe('createImpactSaveFlow', () => {
  it('saves directly when the check reports no impact and stays busy until settled', async () => {
    const callbacks = makeCallbacks(async () => [])
    const flow = createImpactSaveFlow<number>(callbacks)

    flow.request(7)
    expect(flow.isBusy()).toBe(true)
    expect(callbacks.onCheckingChange).toHaveBeenCalledWith(true)
    expect(callbacks.save).not.toHaveBeenCalled()
    await flush()

    expect(callbacks.onCheckingChange).toHaveBeenLastCalledWith(false)
    expect(callbacks.save).toHaveBeenCalledTimes(1)
    expect(callbacks.save).toHaveBeenCalledWith(7)
    expect(callbacks.onConfirmNeeded).not.toHaveBeenCalled()
    // 写请求进行中仍算忙碌，重复提交被忽略。
    flow.request(8)
    expect(callbacks.check).toHaveBeenCalledTimes(1)
    flow.settle()
    expect(flow.isBusy()).toBe(false)
  })

  it('opens one confirmation, writes only once on confirm and ignores repeats while saving', async () => {
    const pending = deferred<DomainImpactEntry[]>()
    const callbacks = makeCallbacks(() => pending.promise)
    const flow = createImpactSaveFlow<number>(callbacks)

    flow.request(7)
    // 检查进行中重复触发被忽略。
    flow.request(8)
    expect(callbacks.check).toHaveBeenCalledTimes(1)
    pending.resolve([impact])
    await flush()

    expect(callbacks.onCheckingChange).toHaveBeenLastCalledWith(false)
    expect(callbacks.onConfirmNeeded).toHaveBeenCalledTimes(1)
    expect(callbacks.onConfirmNeeded).toHaveBeenCalledWith({ impacts: [impact], payload: 7 })
    expect(callbacks.save).not.toHaveBeenCalled()
    expect(flow.isBusy()).toBe(true)
    // 确认框打开期间也不能再发起一次检查。
    flow.request(9)
    expect(callbacks.check).toHaveBeenCalledTimes(1)

    flow.confirm()
    expect(callbacks.save).toHaveBeenCalledTimes(1)
    expect(callbacks.save).toHaveBeenCalledWith(7)
    // 连点确认只写一次；写入中取消也不生效。
    flow.confirm()
    flow.cancel()
    expect(callbacks.save).toHaveBeenCalledTimes(1)
    expect(callbacks.onConfirmClosed).not.toHaveBeenCalled()

    flow.settle()
    expect(flow.isBusy()).toBe(false)
  })

  it('closes without writing on cancel and allows a fresh attempt afterwards', async () => {
    const callbacks = makeCallbacks(async () => [impact])
    const flow = createImpactSaveFlow<number>(callbacks)
    flow.request(7)
    await flush()
    expect(callbacks.onConfirmNeeded).toHaveBeenCalledTimes(1)

    flow.cancel()
    expect(callbacks.save).not.toHaveBeenCalled()
    expect(callbacks.onConfirmClosed).toHaveBeenCalledTimes(1)
    expect(flow.isBusy()).toBe(false)
    // 取消后确认入口已经关闭，迟到的 confirm 不会写入。
    flow.confirm()
    expect(callbacks.save).not.toHaveBeenCalled()

    // 可以重新发起检查并由用户再次确认。
    flow.request(8)
    await flush()
    flow.confirm()
    expect(callbacks.save).toHaveBeenCalledWith(8)
  })

  it('reports a failed check without writing and allows retrying', async () => {
    const failure = new Error('page 2 failed')
    const check = vi
      .fn<(payload: number) => Promise<DomainImpactEntry[]>>()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce([])
    const callbacks = makeCallbacks(check)
    const flow = createImpactSaveFlow<number>(callbacks)

    flow.request(7)
    await flush()

    expect(callbacks.onCheckFailed).toHaveBeenCalledTimes(1)
    expect(callbacks.onCheckFailed).toHaveBeenCalledWith(failure)
    expect(callbacks.onCheckingChange).toHaveBeenLastCalledWith(false)
    expect(callbacks.save).not.toHaveBeenCalled()
    expect(flow.isBusy()).toBe(false)

    flow.request(7)
    await flush()
    expect(check).toHaveBeenCalledTimes(2)
    expect(callbacks.save).toHaveBeenCalledTimes(1)
    expect(callbacks.save).toHaveBeenCalledWith(7)
  })

  it('discards a stale check response after reset and never lets it reach the new round', async () => {
    const first = deferred<DomainImpactEntry[]>()
    const second = deferred<DomainImpactEntry[]>()
    let call = 0
    const check = vi.fn(() => {
      call += 1
      return call === 1 ? first.promise : second.promise
    })
    const callbacks = makeCallbacks(check)
    const flow = createImpactSaveFlow<number>(callbacks)

    flow.request(1)
    flow.reset()
    expect(flow.isBusy()).toBe(false)
    // 新轮次已开始检查时，旧请求才返回：旧结果必须被丢弃，不能打开确认或直接保存。
    flow.request(2)
    expect(check).toHaveBeenCalledTimes(2)
    first.resolve([impact])
    await flush()
    expect(callbacks.onConfirmNeeded).not.toHaveBeenCalled()
    expect(callbacks.save).not.toHaveBeenCalled()
    expect(callbacks.onCheckFailed).not.toHaveBeenCalled()

    second.resolve([impact])
    await flush()
    expect(callbacks.onConfirmNeeded).toHaveBeenCalledTimes(1)
    expect(callbacks.onConfirmNeeded).toHaveBeenCalledWith({ impacts: [impact], payload: 2 })
  })

  it('clearConfirm closes the confirmation but keeps the flow busy until settle', async () => {
    const callbacks = makeCallbacks(async () => [impact])
    const flow = createImpactSaveFlow<number>(callbacks)
    flow.request(7)
    await flush()
    flow.confirm()
    flow.clearConfirm()
    expect(callbacks.onConfirmClosed).toHaveBeenCalledTimes(1)
    expect(flow.isBusy()).toBe(true)
    flow.request(8)
    expect(callbacks.check).toHaveBeenCalledTimes(1)
    flow.settle()
    expect(flow.isBusy()).toBe(false)
  })
})
