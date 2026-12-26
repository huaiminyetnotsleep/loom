import { describe, expect, it } from 'vitest'
import { nextDialogSessionState } from '../notification-dialog-session'

const initial = { open: false, targetKey: null, seq: 0 }

describe('nextDialogSessionState', () => {
  it('changes the session key only when opening or switching target while open', () => {
    // 关闭状态保持原样（包括关闭期间目标变化）。
    const stillClosed = nextDialogSessionState(initial, false, 'a')
    expect(stillClosed).toBe(initial)

    const openedA = nextDialogSessionState(stillClosed, true, 'a')
    expect(openedA).toEqual({ open: true, targetKey: 'a', seq: 1 })

    // 打开期间同一目标重复渲染不换 key。
    expect(nextDialogSessionState(openedA, true, 'a')).toBe(openedA)

    // 打开期间切换目标换 key。
    const openedB = nextDialogSessionState(openedA, true, 'b')
    expect(openedB).toEqual({ open: true, targetKey: 'b', seq: 2 })

    // 关闭时 key 不变，退出动画期间旧树继续挂载。
    const closedB = nextDialogSessionState(openedB, false, null)
    expect(closedB).toEqual({ open: false, targetKey: 'b', seq: 2 })
    expect(closedB.seq).toBe(openedB.seq)
    expect(nextDialogSessionState(closedB, false, 'c').seq).toBe(2)

    // 再次打开（即使目标与上次相同）换新 key。
    const reopenedB = nextDialogSessionState(closedB, true, 'b')
    expect(reopenedB).toEqual({ open: true, targetKey: 'b', seq: 3 })
    expect(reopenedB.seq).not.toBe(closedB.seq)
  })
})
