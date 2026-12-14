import { describe, expect, it } from 'vitest'
import { isSameGridCell, shouldTrackPointer, toGridCell } from '../auth-background'

describe('shouldTrackPointer', () => {
  it('触屏不跟随', () => {
    expect(shouldTrackPointer('touch', false)).toBe(false)
  })

  it('偏好减少动效时不跟随，无论指针类型', () => {
    expect(shouldTrackPointer('mouse', true)).toBe(false)
    expect(shouldTrackPointer('pen', true)).toBe(false)
    expect(shouldTrackPointer('touch', true)).toBe(false)
  })

  it('鼠标与手写笔正常跟随', () => {
    expect(shouldTrackPointer('mouse', false)).toBe(true)
    expect(shouldTrackPointer('pen', false)).toBe(true)
  })
})

describe('toGridCell', () => {
  it('合法坐标返回所在格', () => {
    expect(toGridCell(0, 0)).toEqual({ col: 0, row: 0 })
    expect(toGridCell(35.9, 71.5)).toEqual({ col: 0, row: 1 })
    expect(toGridCell(36, 36)).toEqual({ col: 1, row: 1 })
  })
})

describe('toGridCell 边界', () => {
  it('非法坐标返回 null', () => {
    expect(toGridCell(-1, 0)).toBeNull()
    expect(toGridCell(0, -0.5)).toBeNull()
    expect(toGridCell(Number.NaN, 0)).toBeNull()
    expect(toGridCell(0, Number.POSITIVE_INFINITY)).toBeNull()
  })

  it('网格尺寸非法返回 null', () => {
    expect(toGridCell(10, 10, 0)).toBeNull()
    expect(toGridCell(10, 10, -36)).toBeNull()
  })

  it('支持自定义网格尺寸', () => {
    expect(toGridCell(72, 36, 72)).toEqual({ col: 1, row: 0 })
  })
})

describe('isSameGridCell', () => {
  it('任一为 null 视为不同', () => {
    expect(isSameGridCell(null, { col: 0, row: 0 })).toBe(false)
    expect(isSameGridCell({ col: 0, row: 0 }, null)).toBe(false)
    expect(isSameGridCell(null, null)).toBe(false)
  })

  it('col 与 row 严格相等才算同格', () => {
    expect(isSameGridCell({ col: 1, row: 2 }, { col: 1, row: 2 })).toBe(true)
    expect(isSameGridCell({ col: 1, row: 2 }, { col: 1, row: 3 })).toBe(false)
    expect(isSameGridCell({ col: 1, row: 2 }, { col: 2, row: 2 })).toBe(false)
  })
})
