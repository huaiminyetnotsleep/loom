import type { Ref } from 'react'
import { DOMAIN_BATCH_DELETE_MAX_ITEMS } from '@loom/contracts/domains'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface DomainBatchBarProps {
  /** 已勾选的条数。 */
  count: number
  /** 打开批量删除确认框。 */
  onDelete: () => void
  /** 依赖日期的新页尚未确认等场景下禁用删除入口，仍可用 aria-disabled 保留焦点。 */
  deleteDisabled?: boolean
  /** 清空全部勾选。 */
  onClear: () => void
  /** 删除按钮的 ref；批量确认框关闭后焦点回到这里。 */
  deleteButtonRef?: Ref<HTMLButtonElement>
}

/**
 * 桌面端批量操作栏：悬浮于内容区底部居中，z-30 高于 header、低于对话框。
 * 页面把它渲染在带动画的容器之外（transform 会让 fixed 失效），
 * 并由本组件的 hidden lg:flex 限定只在表格视图出现。
 * fixed 不占文档流：勾选/取消只显隐操作栏，不挤压表格、不移动分页。
 * lg 起容器以侧栏宽度为左边界、右边界为 0，正好在内容区（与分页）居中，并用与侧栏
 * 相同的 200ms transition 跟随折叠/展开；bottom-6 让操作栏坐在分页横带内、上沿停在
 * 表格框架底边下方。域名/站点分页同时传 reserveCenterSpace：较窄桌面收窄两端
 * （紧凑摘要、图标翻页、较窄条数下拉），把中间留给本栏；90rem 起两端与超限提示
 * 恢复完整展示。超限提示在较窄桌面用「最多 N 条」紧凑文案，同样明确并拦下删除入口
 * （aria-disabled + 拦截，不用 disabled 把焦点甩到 body），禁止静默截断。
 */
export function DomainBatchBar({
  count,
  onDelete,
  onClear,
  deleteButtonRef,
  deleteDisabled = false,
}: DomainBatchBarProps) {
  const overLimit = count > DOMAIN_BATCH_DELETE_MAX_ITEMS
  const deleteBlocked = overLimit || deleteDisabled
  return (
    <div className="pointer-events-none fixed bottom-6 left-0 right-0 z-30 hidden justify-center transition-[left] duration-200 lg:left-(--sidebar-width) lg:flex">
      <div
        role="region"
        aria-label="批量操作"
        className="pointer-events-auto flex animate-in slide-in-from-bottom-2 fade-in-0 items-center gap-1.5 rounded-xl border border-border/80 bg-popover/95 p-2 pl-3 shadow-lg backdrop-blur-md duration-200 min-[90rem]:gap-2 min-[90rem]:pl-4"
      >
        <p role="status" className="text-sm whitespace-nowrap text-muted-foreground">
          已选 {count} 条
        </p>
        {overLimit && (
          <p className="text-sm whitespace-nowrap text-destructive">
            <span className="min-[90rem]:hidden">最多 {DOMAIN_BATCH_DELETE_MAX_ITEMS} 条</span>
            <span className="hidden min-[90rem]:inline">
              单次最多删除 {DOMAIN_BATCH_DELETE_MAX_ITEMS} 条
            </span>
          </p>
        )}
        <Button
          ref={deleteButtonRef}
          type="button"
          variant="destructive"
          size="sm"
          aria-disabled={deleteBlocked || undefined}
          className={cn('lg:px-2 min-[90rem]:px-2.5', deleteBlocked && 'opacity-50')}
          onClick={() => {
            if (deleteBlocked) return
            onDelete()
          }}
        >
          删除
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="lg:px-2 min-[90rem]:px-2.5"
          onClick={onClear}
        >
          取消选择
        </Button>
      </div>
    </div>
  )
}
