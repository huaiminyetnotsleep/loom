import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useLoadingStore } from '@/stores/loading'
import { LoomIcon } from './LoomIcon'

const EXIT_DURATION_MS = 220

type LoadingPhase = 'idle' | 'delaying' | 'entering' | 'visible' | 'exiting'

export interface GlobalLoadingProps {
  label?: string
}

/**
 * 全局统一加载遮罩：
 * - `solid` 任务（如受保护路由首次鉴权）立即展示实底遮罩，并在整轮首屏加载结束后一次性平滑淡出；
 * - 常规页面查询支持延迟与淡入淡出过渡，并在释放时保留 1 帧缓冲，避免任务接力时闪跳。
 */
export function GlobalLoading({ label = '加载中…' }: GlobalLoadingProps) {
  const tasks = useLoadingStore((state) => state.tasks)
  const active = tasks.length > 0
  const hasSolidTask = tasks.some((task) => task.solid)
  const delayMs = hasSolidTask
    ? 0
    : tasks.reduce((min, task) => Math.min(min, task.delayMs ?? 0), Number.POSITIVE_INFINITY)

  const [phase, setPhase] = useState<LoadingPhase>(() =>
    active ? (delayMs > 0 ? 'delaying' : 'visible') : 'idle',
  )
  const [solidMode, setSolidMode] = useState(() => hasSolidTask)

  useEffect(() => {
    if (active) {
      if (hasSolidTask) setSolidMode(true)
      if (phase === 'visible') return

      if (phase === 'entering' || phase === 'exiting') {
        const frame = requestAnimationFrame(() => setPhase('visible'))
        return () => cancelAnimationFrame(frame)
      }

      if (delayMs <= 0) {
        setPhase(hasSolidTask ? 'visible' : 'entering')
        return
      }

      if (phase === 'idle') setPhase('delaying')
      const showTimer = setTimeout(() => setPhase('entering'), delayMs)
      return () => clearTimeout(showTimer)
    }

    if (phase === 'idle') return
    if (phase === 'delaying') {
      setPhase('idle')
      setSolidMode(false)
      return
    }

    if (phase === 'entering' || phase === 'visible') {
      // 等待一帧再进入淡出，让同提交周期内接力的新任务无缝保持遮罩可见。
      const frame = requestAnimationFrame(() => setPhase('exiting'))
      return () => cancelAnimationFrame(frame)
    }

    const hideTimer = setTimeout(() => {
      setPhase('idle')
      setSolidMode(false)
    }, EXIT_DURATION_MS)
    return () => clearTimeout(hideTimer)
  }, [active, delayMs, hasSolidTask, phase])

  if (phase === 'idle' || phase === 'delaying') return null

  const visible = phase === 'visible'

  return (
    <div
      role="status"
      aria-live="polite"
      aria-hidden={!visible || undefined}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && !active && phase === 'exiting') {
          setPhase('idle')
          setSolidMode(false)
        }
      }}
      className={cn(
        'fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 px-4 text-sm text-muted-foreground transition-opacity duration-200 ease-out',
        solidMode ? 'bg-background' : 'bg-background/80',
        visible ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <div
        className={cn(
          'flex flex-col items-center gap-3',
          !solidMode && 'rounded-xl border bg-popover px-5 py-3.5 shadow-md',
        )}
      >
        {solidMode && <LoomIcon className="size-9 shadow-xs" />}
        <div className="flex items-center gap-2">
          <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" />
          <span>{label}</span>
        </div>
      </div>
    </div>
  )
}
