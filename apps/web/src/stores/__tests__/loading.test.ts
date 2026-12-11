import { beforeEach, describe, expect, it } from 'vitest'
import { useLoadingStore } from '../loading'

describe('useLoadingStore', () => {
  beforeEach(() => {
    useLoadingStore.setState({ tasks: [] })
  })

  it('tracks unique loading tasks idempotently with options and clears on release', () => {
    const first = Symbol('first')
    const second = Symbol('second')

    useLoadingStore.getState().acquire(first, { solid: true })
    useLoadingStore.getState().acquire(first, { solid: true })
    useLoadingStore.getState().acquire(second, { delayMs: 120 })
    expect(useLoadingStore.getState().tasks).toHaveLength(2)
    expect(useLoadingStore.getState().tasks[0].solid).toBe(true)

    useLoadingStore.getState().release(first)
    expect(useLoadingStore.getState().tasks).toEqual([{ id: second, delayMs: 120 }])

    useLoadingStore.getState().release(second)
    expect(useLoadingStore.getState().tasks).toEqual([])
  })
})
