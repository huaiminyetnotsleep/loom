import { resolveDomainFee, type DomainFeeRecord } from '@/lib/domain-amount'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { TABLE_EMPTY_VALUE_CLASS } from '@/components/shared/list-layout'

/**
 * 「免费」标签：轻描边绿色、无底色，与状态列里绿底填充的「正常」标签区分；
 * 暗色主题换成更亮的绿色文字与描边，保证在深色背景上可读。
 */
function DomainFreeBadge() {
  return (
    <Badge variant="outline" className="border-status-ok/35 text-status-ok">
      免费
    </Badge>
  )
}

/**
 * 表格「费用」单元格（右对齐单行）：优先展示续费金额（中性深色、等宽），
 * 无续费时回退显示购买金额并附轻字「购」；两者都填时悬停 Tooltip 展示明细。
 */
export function DomainFeeCell({ domain }: { domain: DomainFeeRecord }) {
  const display = resolveDomainFee(domain)
  if (display.kind === 'free') return <DomainFreeBadge />
  if (display.kind === 'unset') {
    return <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
  }
  const hasBoth = display.purchase !== null && display.renewal !== null
  const content =
    display.renewal !== null ? (
      <span className="text-sm font-medium whitespace-nowrap text-foreground tabular-nums">
        {display.renewal}
      </span>
    ) : (
      <span className="text-sm whitespace-nowrap tabular-nums">
        <span className="mr-1 text-[11px] text-muted-foreground">购</span>
        <span className="font-medium text-foreground/85">{display.purchase}</span>
      </span>
    )
  if (!hasBoth) return content
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="inline-flex cursor-default rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {content}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6} className="flex-col items-start gap-0.5">
        <span className="tabular-nums">续费 {display.renewal}</span>
        <span className="text-[11px] opacity-80 tabular-nums">购买 {display.purchase}</span>
      </TooltipContent>
    </Tooltip>
  )
}

/** 卡片精简费用文案：返回简短纯文本（如「免费」「$12.88/年」「购 $10.44」），未填写返回 null。 */
export function formatCompactDomainFee(domain: DomainFeeRecord): string | null {
  const display = resolveDomainFee(domain)
  if (display.kind === 'unset') return null
  if (display.kind === 'free') return '免费'
  if (display.renewal !== null) return display.renewal
  if (display.purchase !== null) return `购 ${display.purchase}`
  return null
}
