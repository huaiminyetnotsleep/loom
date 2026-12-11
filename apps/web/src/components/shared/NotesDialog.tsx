import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export interface NotesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 弹窗标题，例如「备注 · example.com」。 */
  title: string
  /** 读屏描述，说明弹窗的用途。 */
  description: string
  /** 备注全文；保留换行，长内容在弹窗内滚动。 */
  content: string | null
  /** 关闭动画结束后恢复焦点；与页面其它对话框使用同一约定。 */
  onCloseAutoFocus?: (event: Event) => void
}

/** 弹窗展示的标题、读屏描述与正文。 */
export interface NotesDisplay {
  title: string
  description: string
  content: string | null
}

/**
 * 计算下一步展示的内容：打开时跟随最新 props；关闭时保持上一次的值。
 * 调用方在关闭的同时会把标题与内容清空，关闭动画期间继续展示最后一次
 * 打开时的内容，避免标题闪成「备注 · 」、正文闪成空白。
 */
export function nextDisplay(open: boolean, props: NotesDisplay, prev: NotesDisplay): NotesDisplay {
  if (!open) return prev
  if (
    prev.title !== props.title ||
    prev.description !== props.description ||
    prev.content !== props.content
  ) {
    return props
  }
  return prev
}

/** 只读备注弹窗：保留换行，长内容在弹窗内滚动。 */
export function NotesDialog({
  open,
  onOpenChange,
  title,
  description,
  content,
  onCloseAutoFocus,
}: NotesDialogProps) {
  const [display, setDisplay] = useState<NotesDisplay>(() => ({ title, description, content }))
  const next = nextDisplay(open, { title, description, content }, display)
  if (next !== display) {
    // 渲染期更新（React 官方模式，与 SiteIcon 相同）：打开期间 props 变化立即同步到展示状态。
    setDisplay(next)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle className="break-all">{display.title}</DialogTitle>
          <DialogDescription className="sr-only">{display.description}</DialogDescription>
        </DialogHeader>
        <p className="max-h-[60vh] overflow-y-auto text-sm wrap-anywhere whitespace-pre-wrap">
          {display.content}
        </p>
      </DialogContent>
    </Dialog>
  )
}
