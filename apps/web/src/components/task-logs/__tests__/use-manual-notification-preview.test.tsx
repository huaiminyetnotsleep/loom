import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ManualNotificationPreviewDto,
  ManualNotificationPreviewRequest,
} from '@loom/contracts/task-logs'
import type { ManualNotificationRequestOptions } from '@/api/task-logs'
import type { ManualPreviewState } from '../manual-preview-controller'
import { useManualNotificationPreview } from '../use-manual-notification-preview'
import { deferred, makeManualPreview } from './fixtures'

interface EffectSlot {
  deps: readonly unknown[] | undefined
  setup: () => void | (() => void)
  cleanup: void | (() => void)
}

const mocks = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  states: [] as unknown[],
  effects: [] as (EffectSlot | undefined)[],
  pending: [] as {
    index: number
    setup: () => void | (() => void)
    deps: readonly unknown[] | undefined
  }[],
  refIndex: 0,
  stateIndex: 0,
  effectIndex: 0,
  getSnapshot: null as (() => ManualPreviewState) | null,
  previewMock:
    vi.fn<
      (
        input: ManualNotificationPreviewRequest,
        options?: ManualNotificationRequestOptions,
      ) => Promise<ManualNotificationPreviewDto>
    >(),
}))

const auth = vi.hoisted(() => ({
  state: { sessionEpoch: 1, isAuthenticated: true },
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useRef: ((initial: unknown) => {
      const index = mocks.refIndex++
      if (index >= mocks.refs.length) mocks.refs[index] = { current: initial }
      return mocks.refs[index]
    }) as typeof actual.useRef,
    useState: ((initial: unknown) => {
      const index = mocks.stateIndex++
      if (index >= mocks.states.length) {
        mocks.states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      }
      const setState = (next: unknown) => {
        mocks.states[index] =
          typeof next === 'function'
            ? (next as (previous: unknown) => unknown)(mocks.states[index])
            : next
      }
      return [mocks.states[index], setState]
    }) as typeof actual.useState,
    useEffect: ((setup: () => void | (() => void), deps?: readonly unknown[]) => {
      const index = mocks.effectIndex++
      mocks.pending.push({ index, setup, deps })
    }) as typeof actual.useEffect,
    useSyncExternalStore: ((
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => unknown,
      _getServerSnapshot?: () => unknown,
    ) => {
      void _getServerSnapshot
      mocks.getSnapshot = getSnapshot as () => ManualPreviewState
      return getSnapshot()
    }) as typeof actual.useSyncExternalStore,
  }
})

vi.mock('@/api/task-logs', () => ({
  previewManualNotification: (
    input: ManualNotificationPreviewRequest,
    options?: ManualNotificationRequestOptions,
  ) => mocks.previewMock(input, options),
}))

vi.mock('@/stores/auth', () => {
  function useAuthStore<T>(selector: (state: typeof auth.state) => T): T {
    return selector(auth.state)
  }
  useAuthStore.getState = () => auth.state
  return { useAuthStore }
})

const TOKEN_A = `v1.${'A'.repeat(43)}`
const TOKEN_B = `v1.${'B'.repeat(43)}`
const TOKEN_C = `v1.${'C'.repeat(43)}`

function makePreview(
  ids: readonly number[],
  confirmToken: string,
  overrides: Partial<ManualNotificationPreviewDto> = {},
): ManualNotificationPreviewDto {
  return makeManualPreview(ids, { confirm_token: confirmToken, ...overrides })
}

function sameDeps(
  previous: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (previous === undefined || next === undefined) return previous === next
  return (
    previous.length === next.length &&
    previous.every((value, index) => Object.is(value, next[index]))
  )
}

let latest: ReturnType<typeof useManualNotificationPreview> | undefined

function commitPending(force = false) {
  const pending = mocks.pending
  mocks.pending = []
  for (const effect of pending) {
    const previous = mocks.effects[effect.index]
    if (!force && previous !== undefined && sameDeps(previous.deps, effect.deps)) continue
    previous?.cleanup?.()
    const cleanup = effect.setup()
    mocks.effects[effect.index] = { deps: effect.deps, setup: effect.setup, cleanup }
  }
}

function renderHook(enabled: boolean) {
  mocks.refIndex = 0
  mocks.stateIndex = 0
  mocks.effectIndex = 0
  mocks.pending = []
  latest = useManualNotificationPreview(enabled)
  commitPending()
  return latest
}

/** 模拟 React 19 StrictMode：同一组件实例上先清理全部 effect，再按原顺序重新建立。 */
function strictModeRerun() {
  for (const effect of mocks.effects) effect?.cleanup?.()
  for (let index = 0; index < mocks.effects.length; index += 1) {
    const effect = mocks.effects[index]
    if (effect === undefined) continue
    effect.cleanup = effect.setup()
  }
}

function currentState(): ManualPreviewState {
  if (mocks.getSnapshot === null) throw new Error('hook 尚未渲染')
  return mocks.getSnapshot()
}

function unmount() {
  for (const effect of mocks.effects) effect?.cleanup?.()
  mocks.effects = []
  mocks.refs = []
  mocks.states = []
  mocks.pending = []
  latest = undefined
}

async function flushMicrotasks() {
  for (let index = 0; index < 10; index += 1) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  mocks.refs = []
  mocks.states = []
  mocks.effects = []
  mocks.pending = []
  mocks.getSnapshot = null
  mocks.previewMock.mockReset()
  auth.state = { sessionEpoch: 1, isAuthenticated: true }
  latest = undefined
})

afterEach(() => {
  unmount()
  vi.useRealTimers()
})

describe('useManualNotificationPreview StrictMode lifecycle', () => {
  it('keeps one controller working after StrictMode effect replay across closed/open, auto and explicit preview, confirm and reopen', async () => {
    let calls = 0
    mocks.previewMock.mockImplementation(async (input) => {
      calls += 1
      const token = calls === 1 ? TOKEN_A : calls === 2 ? TOKEN_B : TOKEN_C
      return makePreview(input.channel_ids, token, { task_type: input.task_type })
    })

    renderHook(false)
    strictModeRerun()
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.previewMock).not.toHaveBeenCalled()
    expect(currentState()).toMatchObject({ status: 'idle', preview: null, notice: null })

    renderHook(true)
    strictModeRerun()
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.previewMock).not.toHaveBeenCalled()
    expect(currentState()).toMatchObject({ status: 'idle', preview: null, notice: null })

    latest?.setInput('manual_notification_test', [2, 1], { auto: true })
    expect(currentState().status).toBe('debouncing')
    await vi.advanceTimersByTimeAsync(399)
    expect(mocks.previewMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await flushMicrotasks()

    expect(mocks.previewMock).toHaveBeenCalledTimes(1)
    expect(mocks.previewMock.mock.calls[0]?.[0]).toEqual({
      task_type: 'manual_notification_test',
      channel_ids: [1, 2],
    })
    expect(currentState()).toMatchObject({
      status: 'ready',
      notice: null,
      preview: {
        task_type: 'manual_notification_test',
        channel_ids: [1, 2],
        confirm_token: TOKEN_A,
      },
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.previewMock).toHaveBeenCalledTimes(1)

    latest?.previewNow()
    await flushMicrotasks()
    expect(mocks.previewMock).toHaveBeenCalledTimes(2)
    expect(currentState()).toMatchObject({
      status: 'ready',
      preview: {
        task_type: 'manual_notification_test',
        channel_ids: [1, 2],
        confirm_token: TOKEN_B,
      },
    })

    renderHook(false)
    expect(currentState()).toMatchObject({ status: 'idle', preview: null, notice: null })
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.previewMock).toHaveBeenCalledTimes(2)

    renderHook(true)
    strictModeRerun()
    expect(currentState()).toMatchObject({ status: 'idle', preview: null, notice: null })
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.previewMock).toHaveBeenCalledTimes(2)

    latest?.setInput('manual_notification_test', [1], { auto: false })
    latest?.previewNow()
    await flushMicrotasks()
    expect(mocks.previewMock).toHaveBeenCalledTimes(3)
    expect(currentState()).toMatchObject({
      status: 'ready',
      preview: {
        task_type: 'manual_notification_test',
        channel_ids: [1],
        confirm_token: TOKEN_C,
      },
    })
  })

  it('aborts and discards on close, ignores late responses after reopen, and cancels debounce on suspend', async () => {
    const first = deferred<ManualNotificationPreviewDto>()
    const second = deferred<ManualNotificationPreviewDto>()
    mocks.previewMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    renderHook(true)
    strictModeRerun()
    latest?.setInput('manual_notification_test', [1], { auto: false })
    latest?.previewNow()
    await flushMicrotasks()
    expect(mocks.previewMock).toHaveBeenCalledTimes(1)
    const firstSignal = mocks.previewMock.mock.calls[0]?.[1]?.signal
    expect(firstSignal?.aborted).toBe(false)

    renderHook(false)
    expect(firstSignal?.aborted).toBe(true)
    expect(currentState()).toMatchObject({ status: 'idle', preview: null })

    renderHook(true)
    strictModeRerun()
    expect(currentState()).toMatchObject({ status: 'idle', preview: null })

    latest?.setInput('manual_notification_test', [2], { auto: false })
    latest?.previewNow()
    await flushMicrotasks()
    expect(mocks.previewMock).toHaveBeenCalledTimes(2)
    second.resolve(makePreview([2], TOKEN_B))
    await flushMicrotasks()
    expect(currentState()).toMatchObject({
      status: 'ready',
      preview: { channel_ids: [2], confirm_token: TOKEN_B },
    })

    first.resolve(makePreview([1], TOKEN_A))
    await flushMicrotasks()
    expect(currentState()).toMatchObject({
      status: 'ready',
      preview: { channel_ids: [2], confirm_token: TOKEN_B },
    })

    latest?.setInput('manual_notification_test', [2, 3], { auto: true })
    expect(currentState().status).toBe('debouncing')
    await vi.advanceTimersByTimeAsync(200)
    renderHook(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.previewMock).toHaveBeenCalledTimes(2)
  })

  it('aborts an in-flight preview on true unmount and ignores its late resolution', async () => {
    const pending = deferred<ManualNotificationPreviewDto>()
    mocks.previewMock.mockReturnValueOnce(pending.promise)
    renderHook(true)
    latest?.setInput('manual_notification_test', [1], { auto: false })
    latest?.previewNow()
    await flushMicrotasks()
    const signal = mocks.previewMock.mock.calls[0]?.[1]?.signal
    expect(signal?.aborted).toBe(false)

    unmount()
    expect(signal?.aborted).toBe(true)
    pending.resolve(makePreview([1], TOKEN_A))
    await flushMicrotasks()
    expect(currentState()).toMatchObject({
      status: 'idle',
      preview: null,
      notice: null,
    })
  })
})
