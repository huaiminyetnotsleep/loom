import type { Ref } from 'react'
import { DOMAIN_BATCH_DELETE_MAX_ITEMS } from '@loom/contracts/domains'
import { Button } from '@/components/ui/button'

export interface DomainBatchBarProps {
  /** 已勾选的条数。 */
  count: number
  /** 打开批量删除确认框。 */
  onDelete: () => void
  /** 清空全部勾选。 */
  onClear: () => void
  /** 删除按钮的 ref；批量确认框关闭后焦点回到这里。 */
  deleteButtonRef?: Ref<HTMLButtonElement>
}

/**
 * 桌面端批量操作栏：悬浮于页面底部居中，z-30 高于 header、低于对话框。
 * 页面把它渲染在带动画的容器之外（transform 会让 fixed 失效），
 * 并由本组件的 hidden lg:flex 限定只在表格视图出现。
 * 勾选超过单次批量上限时明确提示并拦下删除入口（aria-disabled + 拦截，
 * 不用 disabled 把焦点甩到 body），禁止静默截断。
 */
export function DomainBatchBar({ count, onDelete, onClear, deleteButtonRef }: DomainBatchBarProps) {
  const overLimit = count > DOMAIN_BATCH_DELETE_MAX_ITEMS
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-30 hidden justify-center lg:flex">
      <div
        role="region"
        aria-label="批量操作"
        className="pointer-events-auto flex animate-in slide-in-from-bottom-2 fade-in-0 items-center gap-2 rounded-lg border bg-popover p-2 pl-4 shadow-lg duration-200"
      >
        <p role="status" className="text-sm whitespace-nowrap text-muted-foreground">
          已选 {count} 条
        </p>
        {overLimit && (
          <p className="text-sm whitespace-nowrap text-destructive">
            单次最多删除 {DOMAIN_BATCH_DELETE_MAX_ITEMS} 条
          </p>
        )}
        <Button
          ref={deleteButtonRef}
          type="button"
          variant="destructive"
          size="sm"
          aria-disabled={overLimit || undefined}
          className={overLimit ? 'opacity-50' : undefined}
          onClick={() => {
            if (overLimit) return
            onDelete()
          }}
        >
          删除
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onClear}>
          取消选择
        </Button>
      </div>
    </div>
  )
}
