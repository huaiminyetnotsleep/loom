import { describe, expect, it } from 'vitest'
import {
  SNAKE_INITIAL_LENGTH,
  SNAKE_MAX_LENGTH,
  adaptSnakeToBounds,
  chooseNextDirection,
  computeAvoidRect,
  computeGridBounds,
  computeSegmentOpacity,
  createInitialSnake,
  placeFoodAtCell,
  spawnFood,
  stepSnake,
} from '../auth-snake'
import type { GridCell } from '../auth-background'
import type { Direction, GridBounds, GridRect, SnakeState } from '../auth-snake'

/** 线性同余伪随机源：同种子序列固定，便于确定性断言。 */
function createRng(seed: number): () => number {
  let state = seed % 2147483647
  if (state <= 0) state += 2147483646
  return () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647
  }
}

const OPPOSITE: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
}

/** 断言蛇结构合法：不越界、不自交、连续相邻。 */
function expectValidSnake(segments: readonly GridCell[], bounds: GridBounds): void {
  expect(segments.length).toBeGreaterThan(0)
  const seen = new Set<string>()
  for (const [index, cell] of segments.entries()) {
    expect(cell.col).toBeGreaterThanOrEqual(0)
    expect(cell.col).toBeLessThan(bounds.cols)
    expect(cell.row).toBeGreaterThanOrEqual(0)
    expect(cell.row).toBeLessThan(bounds.rows)
    expect(seen.has(`${cell.col},${cell.row}`)).toBe(false)
    seen.add(`${cell.col},${cell.row}`)
    if (index > 0) {
      const prev = segments[index - 1] ?? { col: 0, row: 0 }
      expect(Math.abs(cell.col - prev.col) + Math.abs(cell.row - prev.row)).toBe(1)
    }
  }
}

/** 构造测试用蛇状态。 */
function snakeAt(
  segments: GridCell[],
  direction: Direction,
  food: GridCell | null = null,
): SnakeState {
  return { segments, direction, food, maxLength: 10 }
}

/** 判断格子是否落在矩形内（测试本地版，避免依赖未导出的 inRect）。 */
function cellInRect(cell: GridCell, rect: GridRect): boolean {
  return (
    cell.col >= rect.minCol &&
    cell.col <= rect.maxCol &&
    cell.row >= rect.minRow &&
    cell.row <= rect.maxRow
  )
}

/** 卡片横贯所有列时棋盘分成上下两片互不连通：两格同片即连通（本组 fixture 下的闭式解）。 */
function sameSideOfCard(a: GridCell, b: GridCell, rect: GridRect): boolean {
  return (
    (a.row < rect.minRow && b.row < rect.minRow) || (a.row > rect.maxRow && b.row > rect.maxRow)
  )
}

describe('computeGridBounds', () => {
  it('按网格尺寸向下取整换算', () => {
    expect(computeGridBounds(1280, 800)).toEqual({ cols: 35, rows: 22 })
    expect(computeGridBounds(375, 812)).toEqual({ cols: 10, rows: 22 })
    expect(computeGridBounds(719, 719, 72)).toEqual({ cols: 9, rows: 9 })
  })

  it('非法或非正输入返回 0 规模', () => {
    expect(computeGridBounds(0, 800)).toEqual({ cols: 0, rows: 0 })
    expect(computeGridBounds(-100, 800)).toEqual({ cols: 0, rows: 0 })
    expect(computeGridBounds(Number.NaN, 800)).toEqual({ cols: 0, rows: 0 })
    expect(computeGridBounds(1280, Number.POSITIVE_INFINITY)).toEqual({ cols: 0, rows: 0 })
    expect(computeGridBounds(1280, 800, 0)).toEqual({ cols: 0, rows: 0 })
  })
})

describe('computeAvoidRect', () => {
  it('把内容区换算成覆盖的网格矩形', () => {
    expect(
      computeAvoidRect({ left: 0, top: 0 }, { left: 72, top: 36, width: 144, height: 72 }),
    ).toEqual({ minCol: 2, maxCol: 5, minRow: 1, maxRow: 2 })
    // 右下边缘正好压在网格线上时不多算一格
    expect(
      computeAvoidRect({ left: 0, top: 0 }, { left: 72, top: 36, width: 72, height: 72 }),
    ).toEqual({ minCol: 2, maxCol: 3, minRow: 1, maxRow: 2 })
  })

  it('非法输入返回 null', () => {
    expect(
      computeAvoidRect({ left: 0, top: 0 }, { left: 0, top: 0, width: 0, height: 100 }),
    ).toBeNull()
    expect(
      computeAvoidRect({ left: 0, top: 0 }, { left: 0, top: 0, width: 100, height: Number.NaN }),
    ).toBeNull()
  })
})

describe('computeSegmentOpacity', () => {
  it('蛇头为 1，蛇身单调递减到蛇尾 0.22', () => {
    const total = 8
    expect(computeSegmentOpacity(0, total)).toBe(1)
    let previous = Number.POSITIVE_INFINITY
    for (let index = 0; index < total; index++) {
      const opacity = computeSegmentOpacity(index, total)
      expect(opacity).toBeLessThanOrEqual(previous)
      previous = opacity
    }
    expect(computeSegmentOpacity(total - 1, total)).toBeCloseTo(0.22)
    expect(computeSegmentOpacity(1, total)).toBeCloseTo(0.9)
  })

  it('退化输入不产生异常值', () => {
    expect(computeSegmentOpacity(0, 1)).toBe(1)
    expect(computeSegmentOpacity(1, 1)).toBe(1)
    expect(computeSegmentOpacity(1, 2)).toBe(0.9)
    expect(computeSegmentOpacity(5, 2)).toBe(0.9)
  })
})

describe('createInitialSnake', () => {
  it('桌面规模生成 8 格连续无自交不越界的蛇并带高亮点', () => {
    const bounds: GridBounds = { cols: 35, rows: 22 }
    const state = createInitialSnake(bounds, null, createRng(42))
    expect(state).not.toBeNull()
    if (!state) return
    expectValidSnake(state.segments, bounds)
    expect(state.segments).toHaveLength(SNAKE_INITIAL_LENGTH)
    const food = state.food
    expect(food).not.toBeNull()
    if (!food) return
    expect(state.segments.some((c) => c.col === food.col && c.row === food.row)).toBe(false)
    expect(state.maxLength).toBe(SNAKE_MAX_LENGTH)
  })

  it('窄屏（10×22）同样拿到完整 8 格初始长度', () => {
    const bounds: GridBounds = { cols: 10, rows: 22 }
    const state = createInitialSnake(bounds, null, createRng(7))
    expect(state).not.toBeNull()
    if (!state) return
    expectValidSnake(state.segments, bounds)
    expect(state.segments).toHaveLength(SNAKE_INITIAL_LENGTH)
  })

  it('极小屏返回 null', () => {
    expect(createInitialSnake({ cols: 4, rows: 22 }, null, createRng(1))).toBeNull()
    expect(createInitialSnake({ cols: 5, rows: 4 }, null, createRng(1))).toBeNull()
    expect(createInitialSnake({ cols: 0, rows: 0 }, null, createRng(1))).toBeNull()
  })

  it('初始摆位避开卡片遮挡区', () => {
    const bounds: GridBounds = { cols: 20, rows: 15 }
    const avoid: GridRect = { minCol: 5, maxCol: 14, minRow: 2, maxRow: 12 }
    for (const seed of [1, 2, 3, 4, 5]) {
      const state = createInitialSnake(bounds, avoid, createRng(seed))
      expect(state).not.toBeNull()
      if (!state) continue
      // 内缩区在遮挡区外有整行可用，初始蛇应整体避开卡片
      expect(state.segments.some((cell) => cellInRect(cell, avoid))).toBe(false)
    }
  })
})

describe('spawnFood', () => {
  it('优先内缩 1 格且避开遮挡区', () => {
    const bounds: GridBounds = { cols: 10, rows: 10 }
    for (const seed of [1, 2, 3]) {
      const food = spawnFood(
        bounds,
        [],
        { minCol: 3, maxCol: 6, minRow: 3, maxRow: 6 },
        createRng(seed),
      )
      expect(food).not.toBeNull()
      if (!food) continue
      expect(food.col).toBeGreaterThanOrEqual(1)
      expect(food.col).toBeLessThanOrEqual(8)
      expect(food.row).toBeGreaterThanOrEqual(1)
      expect(food.row).toBeLessThanOrEqual(8)
      expect(cellInRect(food, { minCol: 3, maxCol: 6, minRow: 3, maxRow: 6 })).toBe(false)
    }
  })

  it('从不落在蛇身上', () => {
    const bounds: GridBounds = { cols: 10, rows: 10 }
    for (const seed of [11, 12, 13, 14, 15]) {
      const state = createInitialSnake(bounds, null, createRng(seed))
      expect(state).not.toBeNull()
      if (!state) continue
      const food = state.food
      expect(food).not.toBeNull()
      if (!food) continue
      expect(state.segments.some((c) => c.col === food.col && c.row === food.row)).toBe(false)
    }
  })

  it('内缩区全被占用时回退到全部空格', () => {
    const bounds: GridBounds = { cols: 4, rows: 4 }
    const occupied = [
      { col: 1, row: 1 },
      { col: 2, row: 1 },
      { col: 1, row: 2 },
      { col: 2, row: 2 },
    ]
    const food = spawnFood(bounds, occupied, null, createRng(3))
    expect(food).toEqual({ col: 0, row: 0 })
  })

  it('全满返回 null', () => {
    expect(spawnFood({ cols: 1, rows: 1 }, [{ col: 0, row: 0 }], null, createRng(1))).toBeNull()
    expect(spawnFood({ cols: 0, rows: 0 }, [], null, createRng(1))).toBeNull()
  })

  it('遮挡区覆盖内缩区时回退到遮挡区外的空格', () => {
    const bounds: GridBounds = { cols: 6, rows: 6 }
    const avoid: GridRect = { minCol: 1, maxCol: 4, minRow: 1, maxRow: 4 }
    for (const seed of [1, 2, 3]) {
      const food = spawnFood(bounds, [], avoid, createRng(seed))
      expect(food).not.toBeNull()
      if (!food) continue
      // 内缩区全在卡片里：应回退到边框圈（仍在卡片外）
      expect(cellInRect(food, avoid)).toBe(false)
    }
  })
})

describe('chooseNextDirection', () => {
  it('禁止 180° 立即掉头', () => {
    const bounds: GridBounds = { cols: 10, rows: 10 }
    const state = snakeAt(
      [
        { col: 5, row: 5 },
        { col: 4, row: 5 },
        { col: 3, row: 5 },
        { col: 2, row: 5 },
      ],
      'right',
    )
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(chooseNextDirection(state, bounds, null, createRng(seed))).not.toBe('left')
    }
  })

  it('不穿墙，靠边转向', () => {
    const bounds: GridBounds = { cols: 10, rows: 10 }
    // 头在右墙、向右游：只能上或下
    const atRightWall = snakeAt(
      [
        { col: 9, row: 5 },
        { col: 8, row: 5 },
        { col: 7, row: 5 },
      ],
      'right',
    )
    const turn = chooseNextDirection(atRightWall, bounds, null, createRng(9))
    expect(turn === 'up' || turn === 'down').toBe(true)
    // 头在右上角、向右游：只能向下
    const atCorner = snakeAt(
      [
        { col: 9, row: 0 },
        { col: 8, row: 0 },
      ],
      'right',
    )
    expect(chooseNextDirection(atCorner, bounds, null, createRng(9))).toBe('down')
  })

  it('BFS 朝食物方向走并绕开蛇身', () => {
    const bounds: GridBounds = { cols: 12, rows: 12 }
    const state = snakeAt(
      [
        { col: 6, row: 6 },
        { col: 5, row: 6 },
        { col: 4, row: 6 },
        { col: 3, row: 6 },
        { col: 2, row: 6 },
      ],
      'right',
      { col: 3, row: 7 },
    )
    // 食物在蛇身正下方：向下是最短路线
    expect(chooseNextDirection(state, bounds, null, createRng(5))).toBe('down')
  })

  it('卡片挡住直路时 BFS 从外围绕行', () => {
    const bounds: GridBounds = { cols: 10, rows: 10 }
    const avoid: GridRect = { minCol: 5, maxCol: 6, minRow: 3, maxRow: 5 }
    const state = snakeAt(
      [
        { col: 4, row: 4 },
        { col: 3, row: 4 },
        { col: 2, row: 4 },
      ],
      'right',
      { col: 7, row: 4 },
    )
    for (const seed of [1, 2, 3]) {
      const direction = chooseNextDirection(state, bounds, avoid, createRng(seed))
      // 直路被卡片挡死：只能先绕行（上下），绝不踏入卡片
      expect(direction === 'up' || direction === 'down').toBe(true)
    }
  })

  it('无食物时在合法方向中随机', () => {
    const bounds: GridBounds = { cols: 10, rows: 10 }
    const state = snakeAt(
      [
        { col: 5, row: 5 },
        { col: 4, row: 5 },
      ],
      'right',
    )
    const direction = chooseNextDirection(state, bounds, null, createRng(2))
    expect(direction === 'up' || direction === 'down' || direction === 'right').toBe(true)
    expect(direction).not.toBe('left')
  })

  it('被围死返回 null', () => {
    const bounds: GridBounds = { cols: 5, rows: 5 }
    const trapped = snakeAt(
      [
        { col: 0, row: 0 },
        { col: 1, row: 0 },
        { col: 1, row: 1 },
        { col: 0, row: 1 },
      ],
      'left',
      { col: 0, row: 1 },
    )
    // 唯一可选的下格是蛇尾，但这一步会吃到食物且未达上限，蛇尾不让出 → 无路可走
    expect(chooseNextDirection(trapped, bounds, null, createRng(1))).toBeNull()
  })
})

describe('stepSnake', () => {
  it('吃到高亮点后长度 +1 并刷新新高亮点', () => {
    const bounds: GridBounds = { cols: 12, rows: 12 }
    const state: SnakeState = {
      segments: [
        { col: 5, row: 5 },
        { col: 4, row: 5 },
        { col: 3, row: 5 },
        { col: 2, row: 5 },
      ],
      direction: 'right',
      food: { col: 6, row: 5 },
      maxLength: 10,
    }
    const result = stepSnake(state, bounds, null, createRng(1))
    expect(result.reset).toBe(false)
    expect(result.ateCell).toEqual({ col: 6, row: 5 })
    expect(result.state.segments).toHaveLength(5)
    expect(result.state.direction).toBe('right')
    const food = result.state.food
    expect(food).not.toBeNull()
    if (!food) return
    expect(result.state.segments.some((c) => c.col === food.col && c.row === food.row)).toBe(false)
    expect(food.col === 6 && food.row === 5).toBe(false)
  })

  it('到达上限后吃点不再增长但照常刷新', () => {
    const bounds: GridBounds = { cols: 12, rows: 12 }
    const long: GridCell[] = Array.from({ length: 8 }, (_, index) => ({ col: 7 - index, row: 5 }))
    const state: SnakeState = {
      segments: long,
      direction: 'right',
      food: { col: 8, row: 5 },
      maxLength: 8,
    }
    const result = stepSnake(state, bounds, null, createRng(1))
    expect(result.ateCell).toEqual({ col: 8, row: 5 })
    expect(result.state.segments).toHaveLength(8)
    const food = result.state.food
    expect(food).not.toBeNull()
    if (!food) return
    expect(food.col === 8 && food.row === 5).toBe(false)
    expect(result.state.segments.some((c) => c.col === food.col && c.row === food.row)).toBe(false)
  })

  it('被围死时优雅重置且绝不卡死', () => {
    const bounds: GridBounds = { cols: 5, rows: 5 }
    const trapped = snakeAt(
      [
        { col: 0, row: 0 },
        { col: 1, row: 0 },
        { col: 1, row: 1 },
        { col: 0, row: 1 },
      ],
      'left',
      { col: 0, row: 1 },
    )
    const result = stepSnake(trapped, bounds, null, createRng(3))
    expect(result.reset).toBe(true)
    expect(result.ateCell).toBeNull()
    expectValidSnake(result.state.segments, bounds)
    // 5×5 的初始长度 = min(8, max(5, floor(25*0.1)=2)) = 5
    expect(result.state.segments).toHaveLength(5)
  })

  it('食物缺失时仍能继续游动', () => {
    const bounds: GridBounds = { cols: 10, rows: 10 }
    const state = snakeAt(
      [
        { col: 5, row: 5 },
        { col: 4, row: 5 },
      ],
      'right',
    )
    const result = stepSnake(state, bounds, null, createRng(2))
    expect(result.reset).toBe(false)
    expectValidSnake(result.state.segments, bounds)
    expect(result.state.segments).toHaveLength(2)
  })
})

describe('placeFoodAtCell', () => {
  const base: SnakeState = {
    segments: [
      { col: 5, row: 5 },
      { col: 4, row: 5 },
      { col: 3, row: 5 },
    ],
    direction: 'right',
    food: { col: 8, row: 2 },
    maxLength: 10,
  }
  const bounds: GridBounds = { cols: 10, rows: 10 }

  it('合法空格把食物移过去', () => {
    const next = placeFoodAtCell(base, { col: 1, row: 1 }, bounds)
    expect(next.food).toEqual({ col: 1, row: 1 })
    expect(next).not.toBe(base)
  })

  it('拒绝落在蛇身、越界与非法边界', () => {
    expect(placeFoodAtCell(base, { col: 5, row: 5 }, bounds)).toBe(base)
    expect(placeFoodAtCell(base, { col: 10, row: 3 }, bounds)).toBe(base)
    expect(placeFoodAtCell(base, { col: -1, row: 0 }, bounds)).toBe(base)
    expect(placeFoodAtCell(base, { col: 2, row: 2 }, { cols: 0, rows: 0 })).toBe(base)
  })

  it('食物已在该格时原样返回', () => {
    expect(placeFoodAtCell(base, { col: 8, row: 2 }, bounds)).toBe(base)
  })

  it('拒绝卡片遮挡区内的格子', () => {
    const avoid: GridRect = { minCol: 4, maxCol: 6, minRow: 4, maxRow: 6 }
    expect(placeFoodAtCell(base, { col: 5, row: 5 }, bounds, avoid)).toBe(base)
    expect(placeFoodAtCell(base, { col: 1, row: 1 }, bounds, avoid).food).toEqual({
      col: 1,
      row: 1,
    })
  })
})

describe('adaptSnakeToBounds', () => {
  it('蛇身都在界内时保留蛇身并同步 maxLength，食物越界时重新刷点', () => {
    const state: SnakeState = {
      segments: [
        { col: 6, row: 5 },
        { col: 5, row: 5 },
        { col: 4, row: 5 },
        { col: 3, row: 5 },
        { col: 2, row: 5 },
        { col: 1, row: 5 },
      ],
      direction: 'right',
      food: { col: 8, row: 1 },
      maxLength: 24,
    }
    const adapted = adaptSnakeToBounds(state, { cols: 8, rows: 6 }, null, createRng(4))
    expect(adapted).not.toBeNull()
    if (!adapted) return
    expect(adapted.segments).toEqual(state.segments)
    // 8×6=48 → computeMaxLength = min(24, max(5, floor(14.4)=14)) = 14
    expect(adapted.maxLength).toBe(14)
    const food = adapted.food
    expect(food).not.toBeNull()
    if (!food) return
    expect(cellInRect(food, { minCol: 0, maxCol: 7, minRow: 0, maxRow: 5 })).toBe(true)
    expect(adapted.segments.some((c) => c.col === food.col && c.row === food.row)).toBe(false)
  })

  it('食物仍在界内时保留', () => {
    const state: SnakeState = {
      segments: [
        { col: 6, row: 5 },
        { col: 5, row: 5 },
        { col: 4, row: 5 },
        { col: 3, row: 5 },
        { col: 2, row: 5 },
        { col: 1, row: 5 },
      ],
      direction: 'right',
      food: { col: 8, row: 1 },
      maxLength: 24,
    }
    const adapted = adaptSnakeToBounds(state, { cols: 10, rows: 8 }, null, createRng(4))
    expect(adapted).not.toBeNull()
    if (!adapted) return
    expect(adapted.segments).toEqual(state.segments)
    expect(adapted.food).toEqual({ col: 8, row: 1 })
  })

  it('蛇身越界时重新初始化', () => {
    const bounds: GridBounds = { cols: 8, rows: 8 }
    const state: SnakeState = {
      segments: [
        { col: 9, row: 5 },
        { col: 8, row: 5 },
        { col: 7, row: 5 },
        { col: 6, row: 5 },
        { col: 5, row: 5 },
        { col: 4, row: 5 },
      ],
      direction: 'right',
      food: { col: 2, row: 2 },
      maxLength: 24,
    }
    const adapted = adaptSnakeToBounds(state, bounds, null, createRng(6))
    expect(adapted).not.toBeNull()
    if (!adapted) return
    expectValidSnake(adapted.segments, bounds)
    expect(adapted.segments.some((cell) => cell.col >= 8)).toBe(false)
  })

  it('极小屏返回 null', () => {
    const state = snakeAt([{ col: 2, row: 2 }], 'right')
    expect(adaptSnakeToBounds(state, { cols: 3, rows: 20 }, null, createRng(1))).toBeNull()
  })

  it('食物落入卡片遮挡区时重新刷点', () => {
    const state: SnakeState = {
      segments: [
        { col: 6, row: 5 },
        { col: 5, row: 5 },
        { col: 4, row: 5 },
        { col: 3, row: 5 },
        { col: 2, row: 5 },
        { col: 1, row: 5 },
      ],
      direction: 'right',
      food: { col: 5, row: 3 },
      maxLength: 24,
    }
    const avoid: GridRect = { minCol: 2, maxCol: 6, minRow: 1, maxRow: 6 }
    const adapted = adaptSnakeToBounds(state, { cols: 10, rows: 8 }, avoid, createRng(4))
    expect(adapted).not.toBeNull()
    if (!adapted) return
    expect(adapted.segments).toEqual(state.segments)
    const food = adapted.food
    expect(food).not.toBeNull()
    if (!food) return
    expect(cellInRect(food, avoid)).toBe(false)
    expect(adapted.segments.some((c) => c.col === food.col && c.row === food.row)).toBe(false)
  })
})

describe('连续游动模拟', () => {
  it('200 步内不抛错、不自交、不越界、方向不 180°，且至少吃到一次', () => {
    const bounds: GridBounds = { cols: 35, rows: 22 }
    const avoid: GridRect = { minCol: 12, maxCol: 22, minRow: 4, maxRow: 16 }
    const rng = createRng(2026)
    const first = createInitialSnake(bounds, avoid, rng)
    expect(first).not.toBeNull()
    if (!first) return
    let current: SnakeState = first
    let directionBefore = current.direction
    let eats = 0
    for (let step = 0; step < 200; step++) {
      const result = stepSnake(current, bounds, avoid, rng)
      expect(result.reset).toBe(false)
      expectValidSnake(result.state.segments, bounds)
      expect(result.state.segments.length).toBeLessThanOrEqual(result.state.maxLength)
      expect(result.state.direction).not.toBe(OPPOSITE[directionBefore])
      const headNow = result.state.segments[0]
      if (headNow) {
        // 蛇头永不踏入卡片遮挡区
        expect(cellInRect(headNow, avoid)).toBe(false)
      }
      const food = result.state.food
      if (food) {
        expect(cellInRect(food, avoid)).toBe(false)
        expect(result.state.segments.some((c) => c.col === food.col && c.row === food.row)).toBe(
          false,
        )
      }
      if (result.ateCell) {
        eats += 1
      }
      directionBefore = result.state.direction
      current = result.state
    }
    expect(eats).toBeGreaterThan(0)
  })
})

describe('移动端分隔棋盘（Bug 回归）', () => {
  // 移动端布局：卡片横贯所有列（10 列全被遮挡），把棋盘分成上下两片互不连通的区域
  const bounds: GridBounds = { cols: 10, rows: 22 }
  const avoid: GridRect = { minCol: 0, maxCol: 9, minRow: 6, maxRow: 17 }
  /** 上半片区游动的蛇：蛇头在 (4,3)。 */
  const topSnake = snakeAt(
    [
      { col: 4, row: 3 },
      { col: 3, row: 3 },
      { col: 2, row: 3 },
    ],
    'right',
  )
  /** 下半片区游动的蛇：蛇头在 (5,20)。 */
  const bottomSnake = snakeAt(
    [
      { col: 5, row: 20 },
      { col: 4, row: 20 },
    ],
    'right',
  )

  it('spawnFood 只落在蛇头可达的一侧（上半片区）', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const food = spawnFood(bounds, topSnake.segments, avoid, createRng(seed))
      expect(food).not.toBeNull()
      if (!food) continue
      expect(cellInRect(food, avoid)).toBe(false)
      expect(food.row).toBeLessThan(avoid.minRow)
    }
  })

  it('spawnFood 只落在蛇头可达的一侧（下半片区）', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const food = spawnFood(bounds, bottomSnake.segments, avoid, createRng(seed))
      expect(food).not.toBeNull()
      if (!food) continue
      expect(cellInRect(food, avoid)).toBe(false)
      expect(food.row).toBeGreaterThan(avoid.maxRow)
    }
  })

  it('点击放点拒绝蛇头不可达的一侧，可达侧照常生效', () => {
    // 下半片区点不到
    expect(placeFoodAtCell(topSnake, { col: 5, row: 20 }, bounds, avoid)).toBe(topSnake)
    expect(placeFoodAtCell(topSnake, { col: 0, row: 18 }, bounds, avoid)).toBe(topSnake)
    // 上半片区照常挪动
    const next = placeFoodAtCell(topSnake, { col: 1, row: 1 }, bounds, avoid)
    expect(next).not.toBe(topSnake)
    expect(next.food).toEqual({ col: 1, row: 1 })
  })

  it('视口变化后卡片分隔棋盘：不可达一侧的食物重新刷点', () => {
    const state: SnakeState = {
      segments: topSnake.segments,
      direction: 'right',
      // 食物留在下半片区（界内且不在卡片内，但与蛇头不连通）
      food: { col: 5, row: 20 },
      maxLength: 24,
    }
    const adapted = adaptSnakeToBounds(state, bounds, avoid, createRng(4))
    expect(adapted).not.toBeNull()
    if (!adapted) return
    expect(adapted.segments).toEqual(state.segments)
    const food = adapted.food
    expect(food).not.toBeNull()
    if (!food) return
    expect(cellInRect(food, avoid)).toBe(false)
    expect(food.row).toBeLessThan(avoid.minRow)
  })

  it('视口变化后食物仍在蛇头可达一侧时保留', () => {
    const state: SnakeState = {
      segments: topSnake.segments,
      direction: 'right',
      food: { col: 2, row: 2 },
      maxLength: 24,
    }
    const adapted = adaptSnakeToBounds(state, bounds, avoid, createRng(4))
    expect(adapted).not.toBeNull()
    if (!adapted) return
    expect(adapted.food).toEqual({ col: 2, row: 2 })
  })

  it('连续游动 400 步：高亮点始终与蛇头连通且至少吃到一次', () => {
    const rng = createRng(77)
    const first = createInitialSnake(bounds, avoid, rng)
    expect(first).not.toBeNull()
    if (!first) return
    let current: SnakeState = first
    let eats = 0
    for (let step = 0; step < 400; step++) {
      const result = stepSnake(current, bounds, avoid, rng)
      expectValidSnake(result.state.segments, bounds)
      const head = result.state.segments[0]
      if (!head) return
      expect(cellInRect(head, avoid)).toBe(false)
      const food = result.state.food
      if (food) {
        expect(cellInRect(food, avoid)).toBe(false)
        expect(result.state.segments.some((c) => c.col === food.col && c.row === food.row)).toBe(
          false,
        )
        expect(sameSideOfCard(head, food, avoid)).toBe(true)
      }
      if (result.ateCell) eats += 1
      current = result.state
    }
    expect(eats).toBeGreaterThan(0)
  })
})

describe('蛇头被卡片盖住（可达性退化）', () => {
  const bounds: GridBounds = { cols: 10, rows: 22 }

  it('蛇头贴在卡片边内时，可达性按蛇头退出侧计算', () => {
    const avoid: GridRect = { minCol: 0, maxCol: 9, minRow: 5, maxRow: 17 }
    const state = snakeAt(
      [
        { col: 5, row: 5 },
        { col: 4, row: 5 },
      ],
      'right',
    )
    // 蛇头 (5,5) 被长大的卡片盖住，退出方向朝上：下半片区点不到
    expect(placeFoodAtCell(state, { col: 5, row: 20 }, bounds, avoid)).toBe(state)
    // 上方退出侧照常生效
    const next = placeFoodAtCell(state, { col: 1, row: 1 }, bounds, avoid)
    expect(next.food).toEqual({ col: 1, row: 1 })
  })

  it('蛇头深陷卡片内部时不设限，交由后续步进优雅重置兜底', () => {
    const avoid: GridRect = { minCol: 0, maxCol: 9, minRow: 4, maxRow: 17 }
    const state = snakeAt(
      [
        { col: 5, row: 10 },
        { col: 5, row: 9 },
      ],
      'up',
    )
    // 四周全是卡片格，可达性算不出：不因连通性拒绝放点
    const next = placeFoodAtCell(state, { col: 5, row: 20 }, bounds, avoid)
    expect(next.food).toEqual({ col: 5, row: 20 })
  })

  it('视口变化后蛇头被卡片盖住：食物重刷到蛇头退出侧', () => {
    const avoid: GridRect = { minCol: 0, maxCol: 9, minRow: 5, maxRow: 17 }
    const state: SnakeState = {
      segments: [
        { col: 5, row: 5 },
        { col: 4, row: 5 },
      ],
      direction: 'right',
      food: { col: 5, row: 20 },
      maxLength: 24,
    }
    const adapted = adaptSnakeToBounds(state, bounds, avoid, createRng(4))
    expect(adapted).not.toBeNull()
    if (!adapted) return
    expect(adapted.segments).toEqual(state.segments)
    const food = adapted.food
    expect(food).not.toBeNull()
    if (!food) return
    expect(cellInRect(food, avoid)).toBe(false)
    expect(food.row).toBeLessThan(avoid.minRow)
  })
})
