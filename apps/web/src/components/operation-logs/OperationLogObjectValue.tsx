import { TABLE_EMPTY_VALUE_CLASS } from '@/components/shared/list-layout'
import { cn } from '@/lib/utils'
import type { OperationLogObjectInfo } from './operation-log-labels'

export interface OperationLogObjectValueProps {
  info: OperationLogObjectInfo
  className?: string
  /** 主文本附加类名（如表格/卡片的 line-clamp-2）。 */
  primaryClassName?: string
  /** 次文本附加类名（如详情里更宽松的行高）。 */
  secondaryClassName?: string
}

/**
 * 操作对象快照的只读展示：主文本（名称/编号/数量）+ 次文本（编号/变更数）。
 * 没有对象时渲染空值占位「—」；名称可任意换行，不因超长域名或站点名挤坏布局。
 */
export function OperationLogObjectValue({
  info,
  className,
  primaryClassName,
  secondaryClassName,
}: OperationLogObjectValueProps) {
  if (info.primary === null) {
    return <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
  }
  const secondaryIsCode = info.secondary?.startsWith('#') ?? false
  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5', className)}>
      <span
        className={cn(
          'min-w-0 wrap-anywhere leading-snug text-foreground',
          info.mono ? 'font-mono text-xs' : 'text-sm font-medium',
          info.muted && 'text-xs font-normal text-muted-foreground',
          primaryClassName,
        )}
        title={info.primary}
      >
        {info.primary}
      </span>
      {info.secondary !== null && (
        <span
          className={cn(
            'min-w-0 wrap-anywhere text-xs leading-snug text-muted-foreground',
            secondaryIsCode && 'font-mono',
            info.muted && 'font-sans',
            secondaryClassName,
          )}
          title={info.secondary}
        >
          {info.secondary}
        </span>
      )}
    </div>
  )
}
