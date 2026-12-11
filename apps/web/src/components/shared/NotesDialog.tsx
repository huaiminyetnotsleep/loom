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

/** 只读备注弹窗：保留换行，长内容在弹窗内滚动。 */
export function NotesDialog({
  open,
  onOpenChange,
  title,
  description,
  content,
  onCloseAutoFocus,
}: NotesDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle className="break-all">{title}</DialogTitle>
          <DialogDescription className="sr-only">{description}</DialogDescription>
        </DialogHeader>
        <p className="max-h-[60vh] overflow-y-auto text-sm wrap-anywhere whitespace-pre-wrap">
          {content}
        </p>
      </DialogContent>
    </Dialog>
  )
}
