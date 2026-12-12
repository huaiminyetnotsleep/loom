import type { MouseEvent } from 'react'
import { cn } from '@/lib/utils'

export interface NotesPreviewButtonProps {
  /** 无障碍名称里的对象名，如行标签、站点或域名。 */
  label: string
  /** 备注正文；调用方负责在没有备注时不渲染本按钮。 */
  notes: string
  onOpen: (event: MouseEvent<HTMLButtonElement>) => void
  /** 外边距与宽度随所在视图不同，由调用方注入。 */
  className: string
}

/** 列表行内的备注预览按钮：两行截断展示，点击打开完整备注弹窗。 */
export function NotesPreviewButton({ label, notes, onOpen, className }: NotesPreviewButtonProps) {
  return (
    <button
      type="button"
      aria-label={`查看 ${label} 的完整备注`}
      onClick={onOpen}
      className={cn(
        '-mx-1.5 block cursor-pointer rounded-md px-1.5 py-1 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        className,
      )}
    >
      <span className="line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap">{notes}</span>
    </button>
  )
}
