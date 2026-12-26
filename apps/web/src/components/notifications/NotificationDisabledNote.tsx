import { BellOff } from 'lucide-react'

/** 总开关关闭时的页面顶部提示：明确说明渠道当前不会发送。 */
export function NotificationDisabledNote() {
  return (
    <div
      role="note"
      className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs leading-relaxed text-muted-foreground"
    >
      <BellOff aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/80" />
      <p>通知还没启用，渠道不会发送。可在上方「提醒设置」中打开「启用通知」。</p>
    </div>
  )
}
