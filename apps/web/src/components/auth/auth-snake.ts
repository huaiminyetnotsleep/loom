/**
 * 登录页背景的网格贪吃蛇引擎：纯函数、零 DOM 依赖，random 可注入。
 * 供 AuthBackground.tsx 按 SNAKE_STEP_MS 驱动：蛇在 GRID_SIZE 网格上自动游动，
 * 拐弯去吃高亮点，吃到后变长并刷新新高亮点；被围死时优雅重置，绝不卡死。
 * 卡片遮挡区可能把棋盘分隔成互不连通的多片（移动端整宽卡片），
 * 高亮点尽量落在蛇头所在连通片内（片内无空格时按原档位退回，由优雅重置兜底）。
 */

import { GRID_SIZE, isSameGridCell, type GridCell } from './auth-background'

/** 蛇初始长度（格），不能太短。 */
export const SNAKE_INITIAL_LENGTH = 8
/** 极小屏初始长度下限。 */
export const SNAKE_MIN_LENGTH = 5
/** 蛇长度上限（格）。 */
export const SNAKE_MAX_LENGTH = 24
/** 每步游动间隔（ms）。 */
export const SNAKE_STEP_MS = 140
/** 吃点波纹持续时间（ms），与 style.css 的 login-snake-eat-burst 动画时长一致。 */
export const SNAKE_EAT_BURST_MS = 450
/** 登录成功庆典：蛇冲向品牌 icon 的加速步间隔（ms）。 */
export const SNAKE_FINISH_STEP_MS = 60
/** 吃掉 icon 后爆炸特效的时长（ms），与 style.css 的 login-snake-boom 动画一致；播完才跳转 home。 */
export const SNAKE_BOOM_MS = 1100

export type Direction = 'up' | 'down' | 'left' | 'right'

export interface GridBounds {
  cols: number
  rows: number
}

/** 登录卡片遮挡区域（网格矩形）：移动视为墙（蛇绕行、不钻卡片底下），刷高亮点与初始蛇时避开。 */
export interface GridRect {
  minCol: number
  maxCol: number
  minRow: number
  maxRow: number
}

export interface SnakeState {
  /** segments[0] 为蛇头。 */
  segments: GridCell[]
  direction: Direction
  food: GridCell | null
  maxLength: number
}

const DIRECTIONS: readonly Direction[] = ['up', 'down', 'left', 'right']

/** 边界规模有效：有限且至少 1 格。 */
function isValidBounds(bounds: GridBounds): boolean {
  return (
    Number.isFinite(bounds.cols) &&
    Number.isFinite(bounds.rows) &&
    bounds.cols >= 1 &&
    bounds.rows >= 1
  )
}

/** 格子在边界内。 */
function inBounds(cell: GridCell, bounds: GridBounds): boolean {
  return cell.col >= 0 && cell.col < bounds.cols && cell.row >= 0 && cell.row < bounds.rows
}

/** 格子落在遮挡矩形内；rect 为 null 时恒为 false。 */
function inRect(cell: GridCell, rect: GridRect | null): boolean {
  if (!rect) return false
  return (
    cell.col >= rect.minCol &&
    cell.col <= rect.maxCol &&
    cell.row >= rect.minRow &&
    cell.row <= rect.maxRow
  )
}

/** 格子字典键。 */
function cellKey(cell: GridCell): string {
  return `${cell.col},${cell.row}`
}

/** 遮挡区在边界内的格子键集合（寻路时视作墙）。 */
function rectKeys(bounds: GridBounds, rect: GridRect | null): Set<string> {
  const keys = new Set<string>()
  if (!rect) return keys
  const minCol = Math.max(0, rect.minCol)
  const maxCol = Math.min(bounds.cols - 1, rect.maxCol)
  const minRow = Math.max(0, rect.minRow)
  const maxRow = Math.min(bounds.rows - 1, rect.maxRow)
  for (let row = minRow; row <= maxRow; row++) {
    for (let col = minCol; col <= maxCol; col++) {
      keys.add(`${col},${row}`)
    }
  }
  return keys
}

/** 纯位移：不做边界检查。 */
function offsetCell(cell: GridCell, direction: Direction): GridCell {
  switch (direction) {
    case 'up':
      return { col: cell.col, row: cell.row - 1 }
    case 'down':
      return { col: cell.col, row: cell.row + 1 }
    case 'left':
      return { col: cell.col - 1, row: cell.row }
    case 'right':
      return { col: cell.col + 1, row: cell.row }
  }
}

function oppositeOf(direction: Direction): Direction {
  switch (direction) {
    case 'up':
      return 'down'
    case 'down':
      return 'up'
    case 'left':
      return 'right'
    case 'right':
      return 'left'
  }
}

/** 由相邻两格推断方向：to 在 from 的相邻位置时返回方向，否则 null。 */
function directionBetween(from: GridCell, to: GridCell): Direction | null {
  if (to.col - from.col === 1 && to.row === from.row) return 'right'
  if (to.col - from.col === -1 && to.row === from.row) return 'left'
  if (to.row - from.row === 1 && to.col === from.col) return 'down'
  if (to.row - from.row === -1 && to.col === from.col) return 'up'
  return null
}

/** 把容器像素尺寸换算成网格规模；非法输入返回 { cols: 0, rows: 0 }。 */
export function computeGridBounds(
  width: number,
  height: number,
  gridSize: number = GRID_SIZE,
): GridBounds {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(gridSize) ||
    gridSize <= 0
  ) {
    return { cols: 0, rows: 0 }
  }
  return { cols: Math.floor(width / gridSize), rows: Math.floor(height / gridSize) }
}

/**
 * 把内容区的视口坐标换算成网格矩形（含首尾覆盖格），用于刷高亮点时尽量避开登录卡片。
 * containerRect 必须是「网格原点在视口坐标系的位置」（容器 rect 叠加网格偏移），
 * 与 contentRect 同处视口坐标空间，二者相减才是内容相对网格原点的偏移。
 */
export function computeAvoidRect(
  containerRect: { left: number; top: number },
  contentRect: { left: number; top: number; width: number; height: number },
  gridSize: number = GRID_SIZE,
): GridRect | null {
  const left = contentRect.left - containerRect.left
  const top = contentRect.top - containerRect.top
  if (
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(contentRect.width) ||
    !Number.isFinite(contentRect.height) ||
    contentRect.width <= 0 ||
    contentRect.height <= 0
  ) {
    return null
  }
  return {
    minCol: Math.floor(left / gridSize),
    maxCol: Math.ceil((left + contentRect.width) / gridSize) - 1,
    minRow: Math.floor(top / gridSize),
    maxRow: Math.ceil((top + contentRect.height) / gridSize) - 1,
  }
}

/**
 * 蛇身拖尾渐变：蛇头为 1，蛇身从靠近蛇头的 0.9 线性递减到蛇尾的 0.22。
 */
export function computeSegmentOpacity(index: number, total: number): number {
  if (index <= 0 || total <= 1) return 1
  if (total <= 2) return 0.9
  const progress = (index - 1) / (total - 2)
  return 0.9 - progress * (0.9 - 0.22)
}

/** 初始长度：面积 10% 换算，但不短于下限、不超过初始上限。 */
function computeTargetLength(bounds: GridBounds): number {
  const area = bounds.cols * bounds.rows
  return Math.min(SNAKE_INITIAL_LENGTH, Math.max(SNAKE_MIN_LENGTH, Math.floor(area * 0.1)))
}

/** 长度上限：面积 30% 换算，夹在 [下限, 上限] 之间。 */
function computeMaxLength(bounds: GridBounds): number {
  const area = bounds.cols * bounds.rows
  return Math.min(SNAKE_MAX_LENGTH, Math.max(computeTargetLength(bounds), Math.floor(area * 0.3)))
}

/**
 * 枚举安全区域内水平/竖直摆放的直线蛇（segments[0] 为蛇头，位于远端）。
 * inset 为真时内缩 1 格；摆位撞到 avoidRect 时整条剔除。
 */
function straightPlacements(
  bounds: GridBounds,
  length: number,
  inset: boolean,
  avoidRect: GridRect | null,
): GridCell[][] {
  const minCol = inset ? 1 : 0
  const maxCol = bounds.cols - 1 - (inset ? 1 : 0)
  const minRow = inset ? 1 : 0
  const maxRow = bounds.rows - 1 - (inset ? 1 : 0)
  const result: GridCell[][] = []
  if (maxCol - minCol + 1 >= length) {
    for (let row = minRow; row <= maxRow; row++) {
      for (let startCol = minCol; startCol + length - 1 <= maxCol; startCol++) {
        const cells: GridCell[] = []
        for (let i = length - 1; i >= 0; i--) {
          cells.push({ col: startCol + i, row })
        }
        if (!cells.some((cell) => inRect(cell, avoidRect))) {
          result.push(cells)
        }
      }
    }
  }
  if (maxRow - minRow + 1 >= length) {
    for (let col = minCol; col <= maxCol; col++) {
      for (let startRow = minRow; startRow + length - 1 <= maxRow; startRow++) {
        const cells: GridCell[] = []
        for (let i = length - 1; i >= 0; i--) {
          cells.push({ col, row: startRow + i })
        }
        if (!cells.some((cell) => inRect(cell, avoidRect))) {
          result.push(cells)
        }
      }
    }
  }
  return result
}

/**
 * 生成初始蛇：在安全区域内（内缩 1 格、尽量避开 avoidRect）摆放一条
 * 连续相邻、无自交、不越界的直线蛇；极小屏（任一边小于 5 格）返回 null。
 */
export function createInitialSnake(
  bounds: GridBounds,
  avoidRect: GridRect | null = null,
  random: () => number = Math.random,
): SnakeState | null {
  if (!isValidBounds(bounds) || bounds.cols < 5 || bounds.rows < 5) return null
  const targetLen = computeTargetLength(bounds)
  let pool = straightPlacements(bounds, targetLen, true, avoidRect)
  if (pool.length === 0) pool = straightPlacements(bounds, targetLen, true, null)
  if (pool.length === 0) pool = straightPlacements(bounds, targetLen, false, null)
  if (pool.length === 0) return null
  const picked = pool[Math.floor(random() * pool.length)]
  if (!picked) return null
  const segments = picked
  const head = segments[0]
  const second = segments[1]
  const direction: Direction =
    head && second ? (directionBetween(second, head) ?? 'right') : 'right'
  return {
    segments,
    direction,
    food: spawnFood(bounds, segments, avoidRect, random),
    maxLength: computeMaxLength(bounds),
  }
}

/**
 * 从蛇头出发、以卡片遮挡区为墙的可达格键集合（调用方仅作成员判断，距离值未用）；
 * 返回 null 表示不设限：无遮挡区（无墙则全图连通，检查恒通过）、蛇头缺失，
 * 或蛇头深陷遮挡区内（四周全是墙，可达集除蛇头外为空），交由调用方原有档位
 * 或优雅重置兜底。蛇头恰好被卡片盖住时把蛇头格视作空闲：可达集即蛇头退出侧的区域。
 */
function headReach(
  bounds: GridBounds,
  head: GridCell | undefined,
  avoidRect: GridRect | null,
): ReadonlyMap<string, number> | null {
  if (avoidRect === null || head === undefined) return null
  const walls = rectKeys(bounds, avoidRect)
  walls.delete(cellKey(head))
  const reach = bfsDistances(head, bounds, walls)
  // 蛇头格自身恒在可达集里，除蛇头外没有可去之格时视作不可判定
  return reach.size > 1 ? reach : null
}

/**
 * 刷新高亮点：以蛇头（occupied[0]）为起点、卡片遮挡区为墙做 BFS，优先
 * 「蛇头可达 + 内缩 1 格 + 不在蛇身 + 不在遮挡区」，退回「蛇头可达 +
 * 不在遮挡区」——卡片把棋盘分隔成互不连通的多片时（移动端整宽卡片），
 * 高亮点落在蛇头所在片，蛇才游得到。可达片内没有空格或可达性不设限
 * （无遮挡区、蛇头缺失或深陷遮挡区内）时，退回「不在蛇身 + 不在遮挡区」，
 * 最后退回「不在蛇身」（仅当遮挡区外全满），全满返回 null。
 */
export function spawnFood(
  bounds: GridBounds,
  occupied: readonly GridCell[],
  avoidRect: GridRect | null = null,
  random: () => number = Math.random,
): GridCell | null {
  if (!isValidBounds(bounds)) return null
  const free: GridCell[] = []
  for (let row = 0; row < bounds.rows; row++) {
    for (let col = 0; col < bounds.cols; col++) {
      const cell: GridCell = { col, row }
      if (!occupied.some((item) => isSameGridCell(item, cell))) {
        free.push(cell)
      }
    }
  }
  if (free.length === 0) return null
  const inset = free.filter(
    (cell) =>
      cell.col >= 1 && cell.col <= bounds.cols - 2 && cell.row >= 1 && cell.row <= bounds.rows - 2,
  )
  const tier1 = inset.filter((cell) => !inRect(cell, avoidRect))
  const tier2 = free.filter((cell) => !inRect(cell, avoidRect))
  const tiers = [tier1, tier2, free]
  const reach = headReach(bounds, occupied[0], avoidRect)
  // 可达集除蛇头自身格外必不含卡片格（蛇头格在蛇身上也不进 free），
  // free∩reach 与 tier2∩reach 相同，可达档只需前两档
  const pools =
    reach !== null
      ? [
          tier1.filter((cell) => reach.has(cellKey(cell))),
          tier2.filter((cell) => reach.has(cellKey(cell))),
          ...tiers,
        ]
      : tiers
  const pool = pools.find((items) => items.length > 0)
  return pool ? (pool[Math.floor(random() * pool.length)] ?? null) : null
}

/**
 * 从 start 出发的 BFS 距离场；obstacles 中的格子不可通行。
 * 网格无向，从食物反算的距离即各格到食物的最短步数。
 */
function bfsDistances(
  start: GridCell,
  bounds: GridBounds,
  obstacles: ReadonlySet<string>,
): Map<string, number> {
  const dist = new Map<string, number>()
  if (!inBounds(start, bounds) || obstacles.has(cellKey(start))) return dist
  dist.set(cellKey(start), 0)
  const queue: GridCell[] = [start]
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]
    const currentDist = current ? dist.get(cellKey(current)) : undefined
    if (!current || currentDist === undefined) continue
    for (const direction of DIRECTIONS) {
      const next = offsetCell(current, direction)
      const key = cellKey(next)
      if (dist.has(key) || obstacles.has(key) || !inBounds(next, bounds)) continue
      dist.set(key, currentDist + 1)
      queue.push(next)
    }
  }
  return dist
}

/**
 * 选择下一步方向：过滤越界、180° 掉头、撞蛇身（尾格按是否会生长判断让出）
 * 与踏入卡片遮挡区（蛇绕着表单外围绕行，不钻到卡片底下），
 * 有食物时用 BFS 最短路径起步方向选择，需要绕卡片时 BFS 与可达空间都把卡片格视作墙；
 * 食物不可达或无食物时选可达空格最多的方向，同等最优随机取一，无合法方向返回 null。
 */
export function chooseNextDirection(
  state: SnakeState,
  bounds: GridBounds,
  avoidRect: GridRect | null = null,
  random: () => number = Math.random,
): Direction | null {
  if (!isValidBounds(bounds) || state.segments.length === 0) return null
  const head = state.segments[0]
  if (!head) return null

  const valid: Direction[] = []
  for (const direction of DIRECTIONS) {
    if (direction === oppositeOf(state.direction)) continue
    const next = offsetCell(head, direction)
    if (!inBounds(next, bounds) || inRect(next, avoidRect)) continue
    const growing =
      state.food !== null &&
      isSameGridCell(next, state.food) &&
      state.segments.length < state.maxLength
    const body = growing ? state.segments : state.segments.slice(0, -1)
    if (body.some((cell) => isSameGridCell(cell, next))) continue
    valid.push(direction)
  }
  if (valid.length === 0) return null
  if (state.food === null) {
    return valid[Math.floor(random() * valid.length)] ?? null
  }

  const obstacles = new Set([
    ...state.segments.slice(0, -1).map(cellKey),
    ...rectKeys(bounds, avoidRect),
  ])
  const distances = bfsDistances(state.food, bounds, obstacles)
  const scored = valid.map((direction) => {
    const next = offsetCell(head, direction)
    const dist = distances.get(cellKey(next)) ?? Number.POSITIVE_INFINITY
    const space = bfsDistances(next, bounds, obstacles).size
    return { direction, dist, space }
  })
  const minDist = Math.min(...scored.map((item) => item.dist))
  const onShortest = Number.isFinite(minDist)
    ? scored.filter((item) => item.dist === minDist)
    : scored
  const maxSpace = Math.max(...onShortest.map((item) => item.space))
  const best = onShortest.filter((item) => item.space === maxSpace)
  return best[Math.floor(random() * best.length)]?.direction ?? null
}

export interface StepResult {
  /** 步进后的蛇状态；无法前进且重置失败时原样返回。 */
  state: SnakeState
  /** 本步吃到高亮点时的格子，未吃到为 null。 */
  ateCell: GridCell | null
  /** 被围死触发优雅重置时为 true。 */
  reset: boolean
}

/**
 * 蛇前进一步：无合法方向时调用 createInitialSnake 优雅重置（reset: true），
 * 绝不卡死；吃到高亮点时长度 +1（到达上限后保持不变）并立刻刷新下一个高亮点。
 */
export function stepSnake(
  state: SnakeState,
  bounds: GridBounds,
  avoidRect: GridRect | null = null,
  random: () => number = Math.random,
): StepResult {
  const head = state.segments[0]
  if (!head) return { state, ateCell: null, reset: true }
  const direction = chooseNextDirection(state, bounds, avoidRect, random)
  if (direction === null) {
    const fresh = createInitialSnake(bounds, avoidRect, random)
    if (fresh === null) return { state, ateCell: null, reset: true }
    return { state: fresh, ateCell: null, reset: true }
  }
  const nextHead = offsetCell(head, direction)
  const ateCell = state.food !== null && isSameGridCell(nextHead, state.food) ? nextHead : null
  const growing = ateCell !== null && state.segments.length < state.maxLength
  const segments = [nextHead, ...state.segments]
  if (!growing) {
    segments.pop()
  }
  const food = ateCell !== null ? spawnFood(bounds, segments, avoidRect, random) : state.food
  return {
    state: { ...state, segments, direction, food },
    ateCell,
    reset: false,
  }
}

/**
 * 点击放点：格子合法、不在蛇身且不在卡片遮挡区时把高亮点移过去，否则原样返回。
 * 卡片把棋盘分隔成互不连通的多片时，蛇头不可达的一侧同样拒绝，
 * 避免把高亮点放到蛇永远游不过去的地方。
 */
export function placeFoodAtCell(
  state: SnakeState,
  cell: GridCell,
  bounds: GridBounds,
  avoidRect: GridRect | null = null,
): SnakeState {
  if (!isValidBounds(bounds)) return state
  if (!inBounds(cell, bounds)) return state
  if (inRect(cell, avoidRect)) return state
  if (state.segments.some((segment) => isSameGridCell(segment, cell))) return state
  if (state.food !== null && isSameGridCell(state.food, cell)) return state
  const reach = headReach(bounds, state.segments[0], avoidRect)
  if (reach !== null && !reach.has(cellKey(cell))) return state
  return { ...state, food: { col: cell.col, row: cell.row } }
}

/**
 * 视口变化时适配：任一边小于 5 格返回 null；
 * 蛇身全部在边界内则保留蛇身并同步 maxLength（食物越界、落入遮挡区、
 * 与蛇头不连通或缺失时重新刷点——卡片把棋盘分隔后，高亮点必须留在蛇头一侧）；
 * 蛇身越界则重新初始化。
 */
export function adaptSnakeToBounds(
  state: SnakeState,
  bounds: GridBounds,
  avoidRect: GridRect | null = null,
  random: () => number = Math.random,
): SnakeState | null {
  if (bounds.cols < 5 || bounds.rows < 5) return null
  if (!state.segments.every((cell) => inBounds(cell, bounds))) {
    return createInitialSnake(bounds, avoidRect, random)
  }
  const reach = headReach(bounds, state.segments[0], avoidRect)
  const food = state.food
  const foodOk =
    food !== null &&
    inBounds(food, bounds) &&
    !inRect(food, avoidRect) &&
    (reach === null || reach.has(cellKey(food)))
  return {
    ...state,
    food: foodOk ? food : spawnFood(bounds, state.segments, avoidRect, random),
    maxLength: Math.max(computeMaxLength(bounds), state.segments.length),
  }
}
