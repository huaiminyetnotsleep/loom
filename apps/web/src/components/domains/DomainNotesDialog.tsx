import type { DomainRow } from '@/api'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export interface DomainNotesDialogProps {
  /** 当前要查看备注的域名；null 表示关闭。 */
  domain: DomainRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 关闭动画结束后恢复焦点；与页面其它对话框使用同一约定。 */
  onCloseAutoFocus?: (event: Event) => void
}

/** 只读备注弹窗：保留换行，长内容在弹窗内滚动。 */
export function DomainNotesDialog({
  domain,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: DomainNotesDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle className="break-all">备注 · {domain?.name}</DialogTitle>
          <DialogDescription className="sr-only">查看该域名的完整备注</DialogDescription>
        </DialogHeader>
        <p className="max-h-[60vh] overflow-y-auto text-sm wrap-anywhere whitespace-pre-wrap">
          {domain?.notes}
        </p>
      </DialogContent>
    </Dialog>
  )
}
