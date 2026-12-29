import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TASK_LOG_REQUEST_ID_PATTERN } from '@loom/contracts/task-logs'
import { generateManualRequestId } from '../manual-request-id'
import {
  MANUAL_EXECUTE_TIMEOUT_MS,
  MANUAL_LOOKUP_TIMEOUT_MS,
  MANUAL_PREVIEW_DEBOUNCE_MS,
  MANUAL_PREVIEW_TIMEOUT_MS,
  ManualRequestAbortedError,
  ManualRequestTimeoutError,
  runBoundedRequest,
} from '../manual-request'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('runBoundedRequest', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('exposes bounded defaults covering preview, lookup, 20-channel execute and debounce', () => {
    expect(MANUAL_PREVIEW_DEBOUNCE_MS).toBe(400)
    expect(MANUAL_PREVIEW_TIMEOUT_MS).toBe(15_000)
    expect(MANUAL_LOOKUP_TIMEOUT_MS).toBe(15_000)
    expect(MANUAL_EXECUTE_TIMEOUT_MS).toBe(60_000)
    expect(MANUAL_EXECUTE_TIMEOUT_MS).toBeGreaterThanOrEqual(40_000)
  })

  it('resolves once and passes an internal abort signal', async () => {
    const invoke = vi.fn(async (signal: AbortSignal) => {
      expect(signal.aborted).toBe(false)
      return 'ok'
    })
    await expect(runBoundedRequest({ timeoutMs: 1000, invoke })).resolves.toBe('ok')
    expect(invoke).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
  })

  it('rejects with timeout and aborts the signal even when invoke ignores abort, without retry', async () => {
    let capturedSignal: AbortSignal | undefined
    const invoke = vi.fn(
      (signal: AbortSignal) =>
        new Promise<string>(() => {
          capturedSignal = signal
        }),
    )
    const pending = runBoundedRequest({ timeoutMs: 1000, invoke })
    const expectation = expect(pending).rejects.toBeInstanceOf(ManualRequestTimeoutError)
    await vi.advanceTimersByTimeAsync(1000)
    await expectation
    expect(capturedSignal?.aborted).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('does not turn a late timeout into a value or a late rejection into success', async () => {
    let settle: ((value: string) => void) | undefined
    const invoke = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          settle = resolve
        }),
    )
    const pending = runBoundedRequest({ timeoutMs: 50, invoke })
    const expectation = expect(pending).rejects.toBeInstanceOf(ManualRequestTimeoutError)
    await vi.advanceTimersByTimeAsync(50)
    await expectation
    settle?.('too late')
    await Promise.resolve()
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('rejects with aborted when externally cancelled and aborts underlying signal', async () => {
    const external = new AbortController()
    let capturedSignal: AbortSignal | undefined
    const invoke = vi.fn(
      (signal: AbortSignal) =>
        new Promise<string>(() => {
          capturedSignal = signal
        }),
    )
    const pending = runBoundedRequest({
      timeoutMs: 1000,
      signal: external.signal,
      invoke,
    })
    const expectation = expect(pending).rejects.toBeInstanceOf(ManualRequestAbortedError)
    external.abort()
    await expectation
    expect(capturedSignal?.aborted).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
  })

  it('immediately aborts when the external signal is already aborted', async () => {
    const external = new AbortController()
    external.abort()
    const invoke = vi.fn(async () => 'never')
    await expect(
      runBoundedRequest({ timeoutMs: 1000, signal: external.signal, invoke }),
    ).rejects.toBeInstanceOf(ManualRequestAbortedError)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('propagates an invoke rejection without retrying and clears the timer', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('network down')
    })
    await expect(runBoundedRequest({ timeoutMs: 1000, invoke })).rejects.toThrow('network down')
    expect(invoke).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
  })
})

describe('generateManualRequestId', () => {
  it('produces contract-compliant unique ids without relying on randomUUID', () => {
    const original = globalThis.crypto
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      for (let index = 0; index < bytes.length; index += 1) bytes[index] = index + 1
      return bytes
    })
    vi.stubGlobal('crypto', { getRandomValues })
    try {
      const first = generateManualRequestId()
      expect(TASK_LOG_REQUEST_ID_PATTERN.test(first)).toBe(true)
      expect(first).toMatch(/^manual-[0-9a-f]{32}$/)
      expect(first).not.toContain('undefined')
      expect(getRandomValues).toHaveBeenCalledTimes(1)
    } finally {
      vi.stubGlobal('crypto', original)
    }
  })

  it('uses different ids across calls with real crypto', () => {
    const ids = new Set(Array.from({ length: 50 }, () => generateManualRequestId()))
    expect(ids.size).toBe(50)
    for (const id of ids) expect(TASK_LOG_REQUEST_ID_PATTERN.test(id)).toBe(true)
  })

  it('falls back to timestamp/counter/random when crypto or getRandomValues is unavailable or throws', () => {
    const original = globalThis.crypto
    try {
      vi.stubGlobal('crypto', undefined)
      const first = generateManualRequestId()
      const second = generateManualRequestId()
      expect(TASK_LOG_REQUEST_ID_PATTERN.test(first)).toBe(true)
      expect(TASK_LOG_REQUEST_ID_PATTERN.test(second)).toBe(true)
      expect(first).not.toBe(second)
      expect(first.length).toBeLessThanOrEqual(128)

      vi.stubGlobal('crypto', {
        getRandomValues: () => {
          throw new Error('quota')
        },
      })
      const third = generateManualRequestId()
      expect(TASK_LOG_REQUEST_ID_PATTERN.test(third)).toBe(true)
    } finally {
      vi.stubGlobal('crypto', original)
    }
  })
})
