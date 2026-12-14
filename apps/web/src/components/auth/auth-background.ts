/**
 * 登录页背景的基础纯逻辑：网格尺寸、坐标换算与指针事件过滤。
 * 与 AuthBackground.tsx、auth-snake.ts 分离，便于纯 Node Vitest 覆盖边界。
 */

/** 网格尺寸（px），静态网格、贪吃蛇格子与点击放点换算共用。 */
export const GRID_SIZE = 36

/** 登录页品牌 icon 的 DOM 选择器：网格对齐与庆典目标格都靠它定位。 */
export const BRAND_ICON_SELECTOR = '[data-login-brand-icon]'

export interface GridCell {
  col: number
  row: number
}

/** 判断本次指针事件是否要驱动背景交互：触屏与偏好减少动效时不跟随。 */
export function shouldTrackPointer(pointerType: string, reducedMotion: boolean): boolean {
  if (reducedMotion) return false
  return pointerType !== 'touch'
}

/** 把容器相对坐标换算成网格格子；坐标非法或网格尺寸非法时返回 null。 */
export function toGridCell(x: number, y: number, gridSize: number = GRID_SIZE): GridCell | null {
  if (gridSize <= 0) return null
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return null
  return { col: Math.floor(x / gridSize), row: Math.floor(y / gridSize) }
}

/** 严格比较两个格子是否相同；任一为 null 视为不同。 */
export function isSameGridCell(a: GridCell | null, b: GridCell | null): boolean {
  if (!a || !b) return false
  return a.col === b.col && a.row === b.row
}
