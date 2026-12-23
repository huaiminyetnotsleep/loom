import { resolveDomainFee, type DomainFeeRecord } from '@/lib/domain-amount'
import { Badge } from '@/components/ui/badge'

/**
 * 「免费」标签：轻描边绿色、无底色，与状态列里绿底填充的「正常」标签区分；
 * 暗色主题换成更亮的绿色文字与描边，保证在深色背景上可读。
 */
function DomainFreeBadge() {
  return (
    <Badge
      variant="outline"
      className="border-emerald-500/40 text-emerald-700 dark:border-emerald-400/40 dark:text-emerald-400"
    >
      免费
    </Badge>
  )
}

/** 单条费用文案：「购买」/「续费」用次要文字色，金额用蓝色，数字等宽不折行。 */
function FeeAmount({ label, amount }: { label: string; amount: string }) {
  return (
    <span className="whitespace-nowrap tabular-nums">
      <span className="text-muted-foreground">{label}</span>{' '}
      <span className="font-medium text-blue-600 dark:text-blue-400">{amount}</span>
    </span>
  )
}

/**
 * 表格「费用」单元格：免费只显示「免费」标签；填了金额时购买、续费各占一行；
 * 两项都没填时显示次要文字色的占位符。
 */
export function DomainFeeCell({ domain }: { domain: DomainFeeRecord }) {
  const display = resolveDomainFee(domain)
  if (display.kind === 'free') return <DomainFreeBadge />
  if (display.kind === 'unset') return <span className="text-muted-foreground">—</span>
  return (
    <div className="flex flex-col gap-0.5">
      {display.purchase !== null && <FeeAmount label="购买" amount={display.purchase} />}
      {display.renewal !== null && <FeeAmount label="续费" amount={display.renewal} />}
    </div>
  )
}

/**
 * 卡片费用行：免费显示标签；填了金额时在一行内用间隔点分开，放不下时省略号截断，
 * 悬停经 title 看全文；未填写时整行不渲染。
 */
export function DomainFeeLine({ domain }: { domain: DomainFeeRecord }) {
  const display = resolveDomainFee(domain)
  if (display.kind === 'unset') return null
  if (display.kind === 'free') {
    return (
      <div className="mt-2 flex min-w-0 items-center">
        <DomainFreeBadge />
      </div>
    )
  }
  const bothFilled = display.purchase !== null && display.renewal !== null
  const fullText = [
    display.purchase !== null ? `购买 ${display.purchase}` : null,
    display.renewal !== null ? `续费 ${display.renewal}` : null,
  ]
    .filter((item): item is string => item !== null)
    .join(' · ')
  return (
    <div className="mt-2 min-w-0 truncate text-xs" title={fullText}>
      {display.purchase !== null && <FeeAmount label="购买" amount={display.purchase} />}
      {bothFilled && (
        <>
          {' '}
          <span aria-hidden="true" className="text-muted-foreground/50">
            ·
          </span>{' '}
        </>
      )}
      {display.renewal !== null && <FeeAmount label="续费" amount={display.renewal} />}
    </div>
  )
}
