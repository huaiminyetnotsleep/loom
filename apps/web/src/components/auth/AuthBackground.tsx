import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LoomIcon } from '@/components/layout/LoomIcon'
import { useMediaQuery } from '@/lib/use-media-query'
import { cn } from '@/lib/utils'
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react'
import {
  BRAND_ICON_SELECTOR,
  GRID_SIZE,
  isSameGridCell,
  shouldTrackPointer,
  toGridCell,
} from './auth-background'
import type { GridCell } from './auth-background'
import {
  SNAKE_BOOM_MS,
  SNAKE_EAT_BURST_MS,
  SNAKE_FINISH_STEP_MS,
  SNAKE_STEP_MS,
  adaptSnakeToBounds,
  computeAvoidRect,
  computeGridBounds,
  computeSegmentOpacity,
  createInitialSnake,
  placeFoodAtCell,
  stepSnake,
} from './auth-snake'
import type { GridBounds, GridRect, SnakeState } from './auth-snake'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/** 爆炸碎块的方向偏移（px）：正交与斜向共 8 块网格小方块。 */
const BOOM_SPARKS: ReadonlyArray<readonly [number, number]> = [
  [76, 0],
  [-76, 0],
  [0, 76],
  [0, -76],
  [58, 58],
  [-58, 58],
  [58, -58],
  [-58, -58],
]

/** 把高亮点钉到目标格（前提成立才移动）；庆典冲刺阶段专用。 */
function pinFoodAt(state: SnakeState, target: GridCell, bounds: GridBounds): SnakeState {
  const placed = placeFoodAtCell(state, target, bounds)
  return placed.food && isSameGridCell(placed.food, target) ? placed : state
}

/** 碎块动画参数通过 CSS 自定义属性传给 keyframes。 */
interface BoomSparkStyle extends CSSProperties {
  '--spark-dx': string
  '--spark-dy': string
}

/** 网格原点偏移（px）：使 icon 所在格的中心恰好等于 icon 中心。 */
interface GridOrigin {
  ox: number
  oy: number
}

interface AuthBackgroundProps {
  children: ReactNode
  /** 渲染在右上角安全区的操作位（登录页放 ThemeToggle）。 */
  topRight?: ReactNode
  /** 登录成功庆典：蛇加速冲向品牌 icon（[data-login-brand-icon]）吃掉它并爆炸。 */
  celebrate?: boolean
  /** 蛇吃到 icon 的瞬间回调（登录页此时隐藏 icon）。 */
  onIconDestroyed?: () => void
  /** 爆炸特效结束后的回调（登录页此时跳转 home）。 */
  onCelebrationDone?: () => void
}

export function AuthBackground({
  children,
  topRight,
  celebrate,
  onIconDestroyed,
  onCelebrationDone,
}: AuthBackgroundProps) {
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY)
  const [snake, setSnake] = useState<SnakeState | null>(null)
  /** 吃到高亮点那一格的波纹，SNAKE_EAT_BURST_MS 后清理。 */
  const [eatBurst, setEatBurst] = useState<GridCell | null>(null)
  /** 网格原点偏移（渲染定位与点击换算用）。 */
  const [gridOrigin, setGridOrigin] = useState<GridOrigin>({ ox: 0, oy: 0 })
  const containerRef = useRef<HTMLDivElement | null>(null)
  /** 主内容（登录卡片列）引用：算卡片遮挡区 + 点击放点防误触。 */
  const contentRef = useRef<HTMLDivElement | null>(null)
  const topRightRef = useRef<HTMLDivElement | null>(null)
  /** 定时器回调读取的最新蛇状态镜像，避免重建 interval。 */
  const snakeRef = useRef<SnakeState | null>(null)
  const boundsRef = useRef<GridBounds | null>(null)
  const avoidRectRef = useRef<GridRect | null>(null)
  /** 网格原点偏移镜像：effect 内读取最新值。 */
  const gridOriginRef = useRef<GridOrigin>({ ox: 0, oy: 0 })
  /** 减少动效镜像：布局 effect（空依赖）内读取最新值。 */
  const reducedMotionRef = useRef(reducedMotion)
  reducedMotionRef.current = reducedMotion
  const eatTimerRef = useRef<number | null>(null)
  const intervalRef = useRef<number | null>(null)
  /** 庆典：目标格、安全兜底定时器与阶段（冲刺 → 被吞收缩 → 爆炸完成）。 */
  const [boom, setBoom] = useState<GridCell | null>(null)
  const celebrationPhaseRef = useRef<'idle' | 'rushing' | 'shrinking' | 'done'>('idle')
  const celebrateTargetRef = useRef<GridCell | null>(null)
  /** 布局对齐后品牌 icon 覆盖的格子（庆典目标格从这里读取）。 */
  const alignedIconCellRef = useRef<GridCell | null>(null)
  const celebrateSafetyRef = useRef<number | null>(null)
  /** 爆炸后通知跳转的定时器（卸载时必须清理，防止离开登录页后误跳转）。 */
  const boomTimerRef = useRef<number | null>(null)
  /** 最新回调镜像：定时器回调里读取，避免闭包过期。 */
  const onIconDestroyedRef = useRef(onIconDestroyed)
  const onCelebrationDoneRef = useRef(onCelebrationDone)
  onIconDestroyedRef.current = onIconDestroyed
  onCelebrationDoneRef.current = onCelebrationDone

  /** 庆典收尾：蛇缩完后爆炸并通知登录页隐藏 icon，SNAKE_BOOM_MS 后通知完成跳转。 */
  const finishCelebration = useCallback((cell: GridCell) => {
    if (celebrationPhaseRef.current === 'done') return
    celebrationPhaseRef.current = 'done'
    if (celebrateSafetyRef.current !== null) {
      window.clearTimeout(celebrateSafetyRef.current)
      celebrateSafetyRef.current = null
    }
    setBoom(cell)
    onIconDestroyedRef.current?.()
    boomTimerRef.current = window.setTimeout(() => {
      boomTimerRef.current = null
      onCelebrationDoneRef.current?.()
    }, SNAKE_BOOM_MS)
  }, [])

  // 卸载兜底：清掉所有未到期定时器，防止离开登录页后仍误触发跳转或波纹清理。
  useEffect(
    () => () => {
      if (eatTimerRef.current !== null) {
        window.clearTimeout(eatTimerRef.current)
      }
      if (boomTimerRef.current !== null) {
        window.clearTimeout(boomTimerRef.current)
      }
      if (celebrateSafetyRef.current !== null) {
        window.clearTimeout(celebrateSafetyRef.current)
      }
    },
    [],
  )

  // 几何同步：监听容器与主内容尺寸，更新网格规模；格子原点随品牌 icon 对齐
  //（icon 自身不移动，网格整体平移 < 半格，使 icon 所在格中心 == icon 中心），
  // 并创建/适配蛇。layout effect 时机：首帧渲染前完成对齐，避免闪动。
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    let cancelled = false

    const syncGeometry = () => {
      boundsRef.current = computeGridBounds(container.clientWidth, container.clientHeight)
    }

    // 网格随 icon 对齐：icon 中心恰好落在某个格子的正中心。
    // 只做数值换算并平移网格背景，icon 保持自然布局位置（与标题/卡片始终居中一致）。
    const alignGridToIcon = () => {
      const icon = container.querySelector<HTMLElement>(BRAND_ICON_SELECTOR)
      const bounds = boundsRef.current
      if (!icon || !bounds || bounds.cols < 1 || bounds.rows < 1) return
      const cRect = container.getBoundingClientRect()
      const iRect = icon.getBoundingClientRect()
      const centerX = iRect.left - cRect.left + iRect.width / 2
      const centerY = iRect.top - cRect.top + iRect.height / 2
      const mod = (value: number) => ((value % GRID_SIZE) + GRID_SIZE) % GRID_SIZE
      const origin: GridOrigin = {
        ox: mod(centerX - GRID_SIZE / 2),
        oy: mod(centerY - GRID_SIZE / 2),
      }
      const cell = toGridCell(centerX - origin.ox, centerY - origin.oy)
      if (!cell) return
      // 原点没变就不触发重渲染（ResizeObserver 每帧都会跑到这里）
      if (origin.ox !== gridOriginRef.current.ox || origin.oy !== gridOriginRef.current.oy) {
        setGridOrigin(origin)
      }
      gridOriginRef.current = origin
      alignedIconCellRef.current = cell
    }

    const ensureSnake = () => {
      // 庆典进行中不动蛇与目标：几何仍可同步，但不得重生/挪动庆典中的蛇
      if (celebrationPhaseRef.current !== 'idle') return
      const bounds = boundsRef.current
      if (!bounds) return
      if (reducedMotionRef.current || bounds.cols < 5 || bounds.rows < 5) {
        snakeRef.current = null
        setSnake(null)
        return
      }
      const current = snakeRef.current
      const next =
        current === null
          ? createInitialSnake(bounds, avoidRectRef.current)
          : adaptSnakeToBounds(current, bounds, avoidRectRef.current)
      snakeRef.current = next
      setSnake(next)
    }

    const refresh = () => {
      syncGeometry()
      if (celebrationPhaseRef.current === 'idle') {
        alignGridToIcon()
      }
      const origin = gridOriginRef.current
      const content = contentRef.current
      if (content) {
        // computeAvoidRect 要求两个 rect 在同一坐标空间：把容器视口原点叠加网格原点，
        // 才能把 content 的视口 rect 换算到「已偏移网格」的格子坐标。
        const containerRect = container.getBoundingClientRect()
        avoidRectRef.current = computeAvoidRect(
          { left: containerRect.left + origin.ox, top: containerRect.top + origin.oy },
          content.getBoundingClientRect(),
        )
      } else {
        avoidRectRef.current = null
      }
      ensureSnake()
    }
    refresh()
    // 字体加载完成会改变文本布局，重新对齐一次
    document.fonts.ready
      .then(() => {
        if (!cancelled) refresh()
      })
      .catch(() => {})
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', refresh)
      return () => {
        cancelled = true
        window.removeEventListener('resize', refresh)
      }
    }
    const observer = new ResizeObserver(refresh)
    observer.observe(container)
    const content = contentRef.current
    if (content) observer.observe(content)
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [])

  // 偏好减少动效时：停掉跟随层，清空蛇与波纹及未到期定时器。
  useEffect(() => {
    if (!reducedMotion) return
    containerRef.current?.style.setProperty('--pointer-active', '0')
    // 庆典中被切到减少动效：立即收尾并进入系统，绝不卡死在登录页
    if (
      celebrationPhaseRef.current === 'rushing' ||
      celebrationPhaseRef.current === 'shrinking' ||
      boomTimerRef.current !== null
    ) {
      if (celebrateSafetyRef.current !== null) {
        window.clearTimeout(celebrateSafetyRef.current)
        celebrateSafetyRef.current = null
      }
      if (boomTimerRef.current !== null) {
        window.clearTimeout(boomTimerRef.current)
        boomTimerRef.current = null
      }
      celebrationPhaseRef.current = 'done'
      onCelebrationDoneRef.current?.()
    }
    snakeRef.current = null
    setSnake(null)
    setEatBurst(null)
    if (eatTimerRef.current !== null) {
      window.clearTimeout(eatTimerRef.current)
      eatTimerRef.current = null
    }
  }, [reducedMotion])

  // 贪吃蛇节拍：平时 SNAKE_STEP_MS 一步，庆典中加速为 SNAKE_FINISH_STEP_MS；
  // 标签页不可见时暂停，重新可见时恢复。
  useEffect(() => {
    if (reducedMotion) return

    const tick = () => {
      const bounds = boundsRef.current
      if (!bounds || bounds.cols < 5 || bounds.rows < 5) return
      const current = snakeRef.current
      if (!current) {
        // 庆典进行中/已收尾时不重生蛇（蛇已被 icon 吞掉，等爆炸后跳转）
        if (celebrationPhaseRef.current !== 'idle') return
        const fresh = createInitialSnake(bounds, avoidRectRef.current)
        snakeRef.current = fresh
        setSnake(fresh)
        return
      }
      // 庆典收缩阶段：蛇不再移动，尾巴逐拍缩进 icon，完全被遮住后才爆炸
      if (celebrationPhaseRef.current === 'shrinking') {
        const rest = current.segments.slice(0, -1)
        if (rest.length === 0) {
          snakeRef.current = null
          setSnake(null)
          const cell = celebrateTargetRef.current ?? current.segments[0]
          if (cell) {
            finishCelebration(cell)
          }
        } else {
          const shrunk: SnakeState = { ...current, segments: rest }
          snakeRef.current = shrunk
          setSnake(shrunk)
        }
        return
      }
      // 庆典冲刺阶段：食物必须钉在 icon 格（蛇身恰好压住被拒时下一拍重试）
      let from = current
      if (celebrationPhaseRef.current === 'rushing' && celebrateTargetRef.current) {
        from = pinFoodAt(from, celebrateTargetRef.current, bounds)
      }
      // 庆典冲刺中放开卡片墙：蛇可以穿过表单区直奔 icon
      const { state, ateCell } = stepSnake(
        from,
        bounds,
        celebrationPhaseRef.current === 'rushing' ? null : avoidRectRef.current,
      )
      let nextState = state
      if (ateCell) {
        if (
          celebrationPhaseRef.current === 'rushing' &&
          celebrateTargetRef.current &&
          isSameGridCell(ateCell, celebrateTargetRef.current)
        ) {
          // 吃到 icon：转收缩阶段，蛇不再乱跑，也不再刷新食物
          celebrationPhaseRef.current = 'shrinking'
          nextState = { ...state, food: null }
          if (celebrateSafetyRef.current !== null) {
            window.clearTimeout(celebrateSafetyRef.current)
            celebrateSafetyRef.current = null
          }
        } else {
          setEatBurst(ateCell)
          if (eatTimerRef.current !== null) {
            window.clearTimeout(eatTimerRef.current)
          }
          eatTimerRef.current = window.setTimeout(() => {
            eatTimerRef.current = null
            setEatBurst(null)
          }, SNAKE_EAT_BURST_MS)
        }
      }
      snakeRef.current = nextState
      setSnake(nextState)
    }

    const start = () => {
      if (intervalRef.current === null) {
        intervalRef.current = window.setInterval(
          tick,
          celebrate ? SNAKE_FINISH_STEP_MS : SNAKE_STEP_MS,
        )
      }
    }
    const stop = () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current)
        intervalRef.current = null
      }
    }
    const handleVisibility = () => {
      if (document.hidden) {
        stop()
      } else {
        start()
      }
    }

    start()
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [reducedMotion, celebrate, finishCelebration])

  // 登录成功庆典启动：把高亮点钉在品牌 icon 已对齐的格子上，并设超时兜底（绝不卡在登录页）。
  useEffect(() => {
    if (!celebrate) return
    if (reducedMotion) {
      // 庆典未启动就被减少动效打断：仅在尚未收尾时进入系统
      if (celebrationPhaseRef.current !== 'done') {
        onCelebrationDoneRef.current?.()
      }
      return
    }
    const container = containerRef.current
    const bounds = boundsRef.current
    const icon = container?.querySelector(BRAND_ICON_SELECTOR)
    const aligned = alignedIconCellRef.current
    const current = snakeRef.current
    if (
      !container ||
      !bounds ||
      bounds.cols < 5 ||
      bounds.rows < 5 ||
      !icon ||
      !current ||
      !aligned
    ) {
      // 庆典前提不成立（极小屏或蛇/icon 未就绪）：跳过特效立即进入系统，不白等兜底
      onCelebrationDoneRef.current?.()
      return
    }
    // 目标格即布局期已对齐的格子；icon 全程静止，不平移
    const target: GridCell = aligned
    celebrateTargetRef.current = target
    celebrationPhaseRef.current = 'rushing'
    // 立刻把食物钉在 icon 格（此处有意不传遮挡区，允许落在表单区）
    const pinned = pinFoodAt(current, target, bounds)
    if (pinned !== current) {
      snakeRef.current = pinned
      setSnake(pinned)
    }
    celebrateSafetyRef.current = window.setTimeout(() => {
      celebrateSafetyRef.current = null
      if (celebrationPhaseRef.current === 'rushing') {
        finishCelebration(target)
      }
    }, 4000)
    return () => {
      if (celebrateSafetyRef.current !== null) {
        window.clearTimeout(celebrateSafetyRef.current)
        celebrateSafetyRef.current = null
      }
    }
  }, [celebrate, reducedMotion, finishCelebration])

  // 指针移动：只写 CSS 变量，不触发重渲染。
  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const container = containerRef.current
    if (!container) return
    if (!shouldTrackPointer(event.pointerType, reducedMotion)) return

    const rect = container.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    container.style.setProperty('--pointer-x', `${x}px`)
    container.style.setProperty('--pointer-y', `${y}px`)
    container.style.setProperty('--pointer-active', '1')
  }

  const handlePointerLeave = () => {
    containerRef.current?.style.setProperty('--pointer-active', '0')
  }

  // 点击空白背景放新高亮点：点在主内容或右上角槽位内时不生效。
  const handleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (reducedMotion) return
    // 庆典期间禁止挪动钉在 icon 上的目标食物
    if (celebrationPhaseRef.current !== 'idle') return
    const container = containerRef.current
    const current = snakeRef.current
    if (!container || !current) return
    const target = event.target
    if (target instanceof Node) {
      if (contentRef.current?.contains(target)) return
      if (topRightRef.current?.contains(target)) return
    }
    const rect = container.getBoundingClientRect()
    const cell = toGridCell(
      event.clientX - rect.left - gridOrigin.ox,
      event.clientY - rect.top - gridOrigin.oy,
    )
    const bounds = boundsRef.current
    if (!cell || !bounds) return
    const next = placeFoodAtCell(current, cell, bounds, avoidRectRef.current)
    snakeRef.current = next
    setSnake(next)
  }

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={handleClick}
      className={cn(
        'relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-linear-to-b from-muted/75 via-background to-muted/55 px-4 py-12',
        boom && 'login-page-shake',
      )}
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        {/* L1 静态网格：原点随品牌 icon 对齐 */}
        <div
          className="absolute inset-0 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] opacity-45 [mask-image:radial-gradient(ellipse_70%_60%_at_50%_44%,#000_20%,transparent_100%)]"
          style={{
            backgroundSize: `${GRID_SIZE}px ${GRID_SIZE}px`,
            backgroundPosition: `${gridOrigin.ox}px ${gridOrigin.oy}px`,
          }}
        />
        {/* L2 指针跟随层：高亮网格与光标柔光，透明度由 --pointer-active 控制 */}
        {!reducedMotion && (
          <div
            className="absolute inset-0 transition-opacity duration-500"
            style={{ opacity: 'var(--pointer-active, 0)' }}
          >
            <div
              className="absolute inset-0 bg-[linear-gradient(to_right,var(--foreground)_1px,transparent_1px),linear-gradient(to_bottom,var(--foreground)_1px,transparent_1px)] opacity-[0.14] dark:opacity-[0.2]"
              style={{
                backgroundSize: `${GRID_SIZE}px ${GRID_SIZE}px`,
                backgroundPosition: `${gridOrigin.ox}px ${gridOrigin.oy}px`,
                maskImage:
                  'radial-gradient(240px circle at var(--pointer-x, 50%) var(--pointer-y, 44%), #000 0%, transparent 100%)',
                WebkitMaskImage:
                  'radial-gradient(240px circle at var(--pointer-x, 50%) var(--pointer-y, 44%), #000 0%, transparent 100%)',
              }}
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'radial-gradient(380px circle at var(--pointer-x, 50%) var(--pointer-y, 44%), color-mix(in oklab, var(--primary) 8%, transparent), transparent 70%)',
              }}
            />
          </div>
        )}
        {/* L3 贪吃蛇：客户端 effect 驱动，SSR 首屏不渲染 */}
        {!reducedMotion && snake && (
          <>
            {snake.food && (
              <div
                data-snake-food="true"
                className="absolute"
                style={{
                  left: gridOrigin.ox + snake.food.col * GRID_SIZE,
                  top: gridOrigin.oy + snake.food.row * GRID_SIZE,
                  width: GRID_SIZE,
                  height: GRID_SIZE,
                }}
              >
                <div className="login-snake-food-pulse absolute inset-[3px] rounded-full bg-primary/20 ring-1 ring-primary/45" />
                <div
                  className="login-snake-food-pulse absolute inset-[3px] rounded-full bg-primary/10 ring-1 ring-primary/30"
                  style={{ animationDelay: '700ms' }}
                />
                <div className="absolute inset-[9px]">
                  <LoomIcon className="size-full drop-shadow-[0_0_8px_var(--primary)]" />
                </div>
              </div>
            )}
            {eatBurst && (
              <div
                className="login-snake-eat-burst absolute inset-0 rounded-[6px] bg-primary/20 ring-1 ring-inset ring-primary/40"
                style={{
                  left: gridOrigin.ox + eatBurst.col * GRID_SIZE,
                  top: gridOrigin.oy + eatBurst.row * GRID_SIZE,
                  width: GRID_SIZE,
                  height: GRID_SIZE,
                }}
              />
            )}
            {snake.segments.map((segment, index) => (
              <div
                key={`${segment.col}-${segment.row}`}
                data-snake-head={index === 0 ? 'true' : undefined}
                data-snake-segment={index === 0 ? undefined : 'true'}
                className="absolute"
                style={{
                  left: gridOrigin.ox + segment.col * GRID_SIZE,
                  top: gridOrigin.oy + segment.row * GRID_SIZE,
                  width: GRID_SIZE,
                  height: GRID_SIZE,
                  opacity:
                    index === 0 ? undefined : computeSegmentOpacity(index, snake.segments.length),
                }}
              >
                <div
                  className={
                    index === 0
                      ? 'absolute inset-[2px] rounded-[6px] bg-primary/35 ring-1 ring-inset ring-primary/55 dark:bg-primary/45 dark:ring-primary/65'
                      : 'absolute inset-[3px] rounded-[5px] bg-primary/25 ring-1 ring-inset ring-primary/30 dark:bg-primary/35 dark:ring-primary/40'
                  }
                />
              </div>
            ))}
          </>
        )}
        {/* 爆炸特效独立于蛇渲染：蛇被 icon 吞掉后（snake 为 null）爆炸才登场 */}
        {!reducedMotion && boom && (
          <div
            data-snake-boom="true"
            className="absolute"
            style={{
              left: gridOrigin.ox + boom.col * GRID_SIZE,
              top: gridOrigin.oy + boom.row * GRID_SIZE,
              width: GRID_SIZE,
              height: GRID_SIZE,
            }}
          >
            <div className="login-snake-boom-flash absolute inset-0 rounded-[10px] bg-primary/70" />
            <div className="login-snake-boom-ring absolute inset-0 rounded-full ring-2 ring-primary" />
            <div
              className="login-snake-boom-ring absolute inset-[3px] rounded-full ring-2 ring-primary/70"
              style={{ animationDelay: '120ms' }}
            />
            <div
              className="login-snake-boom-ring absolute inset-[6px] rounded-full ring-2 ring-primary/50"
              style={{ animationDelay: '240ms' }}
            />
            {BOOM_SPARKS.map(([dx, dy], index) => {
              const sparkStyle: BoomSparkStyle = {
                '--spark-dx': `${dx}px`,
                '--spark-dy': `${dy}px`,
                animationDelay: `${60 + index * 20}ms`,
              }
              return (
                <div
                  key={`${dx},${dy}`}
                  className="login-snake-boom-spark absolute top-1/2 left-1/2 size-1.5 -mt-[3px] -ml-[3px] rounded-[2px] bg-primary/80"
                  style={sparkStyle}
                />
              )
            })}
          </div>
        )}
        {/* L4 顶部光晕 */}
        <div className="absolute -top-32 left-1/2 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-primary/[0.06] blur-3xl dark:bg-primary/[0.08]" />
        {/* L5 中央光晕 */}
        <div className="absolute top-1/2 left-1/2 h-[340px] w-[460px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/[0.03] blur-3xl" />
      </div>
      {topRight !== undefined && (
        <div
          ref={topRightRef}
          className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] z-10 sm:right-8 sm:top-8"
        >
          {topRight}
        </div>
      )}
      {/* 主内容引用：这里统一约束内容列宽度，用于算卡片遮挡区与点击防误触 */}
      <div
        ref={contentRef}
        className="relative z-10 flex w-full max-w-[380px] flex-col items-center"
      >
        {children}
      </div>
    </div>
  )
}
