import { describe, expect, it, vi } from 'vitest'
import { focusFirstVisible, type FocusCandidate } from '../focus'

function element({ connected = true, visible = true } = {}) {
  const focus = vi.fn()
  const candidate: FocusCandidate = {
    isConnected: connected,
    getClientRects: () => ({ length: visible ? 1 : 0 }),
    focus,
  }
  return { candidate, focus }
}

describe('focusFirstVisible', () => {
  it('focuses the first connected and visible candidate', () => {
    const first = element()
    const second = element()

    expect(focusFirstVisible(first.candidate, second.candidate)).toBe(true)
    expect(first.focus).toHaveBeenCalledOnce()
    expect(second.focus).not.toHaveBeenCalled()
  })

  it('skips a disconnected trigger and falls back to a stable control', () => {
    const opener = element({ connected: false })
    const fallback = element()

    expect(focusFirstVisible(opener.candidate, fallback.candidate)).toBe(true)
    expect(opener.focus).not.toHaveBeenCalled()
    expect(fallback.focus).toHaveBeenCalledOnce()
  })

  it('skips a trigger hidden by a breakpoint change', () => {
    const opener = element({ visible: false })
    const fallback = element()

    expect(focusFirstVisible(opener.candidate, fallback.candidate)).toBe(true)
    expect(opener.focus).not.toHaveBeenCalled()
    expect(fallback.focus).toHaveBeenCalledOnce()
  })

  it('reports failure when no candidate is usable', () => {
    const hidden = element({ visible: false })

    expect(focusFirstVisible(null, undefined, hidden.candidate)).toBe(false)
    expect(hidden.focus).not.toHaveBeenCalled()
  })
})
