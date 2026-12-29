import type { NotificationChannelDto } from '@loom/contracts/notifications'
import { NotificationChannelBadge } from '@/components/notifications/NotificationChannelBadge'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'
import {
  areAllEnabledChannelsSelected,
  selectAllEnabledChannelIds,
  toggleManualChannelId,
} from './manual-notification-selection'

export interface ManualChannelPickerProps {
  channels: readonly NotificationChannelDto[]
  loading: boolean
  failed: boolean
  retrying: boolean
  onRetry: () => void
  selectedIds: readonly number[]
  onChange: (nextSelectedIds: number[]) => void
  /** 确认请求在途时锁定控件（aria-disabled + 真实拦截，不使用原生 disabled）。 */
  disabled?: boolean
}

function ChannelListSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-2">
      <span className="sr-only">正在加载通知渠道…</span>
      {[0, 1, 2].map((item) => (
        <div key={item} className="h-12 animate-pulse rounded-lg bg-muted/60" />
      ))}
    </div>
  )
}

/**
 * 手动触发的通知渠道选择：只允许明确选择已启用渠道，停用渠道禁选但可见；
 * 支持单选、多选、全选已启用与清空；后台新增渠道不会静默选入。
 */
export function ManualChannelPicker({
  channels,
  loading,
  failed,
  retrying,
  onRetry,
  selectedIds,
  onChange,
  disabled = false,
}: ManualChannelPickerProps) {
  const enabledIds = selectAllEnabledChannelIds(channels)
  const enabledCount = enabledIds.length
  const allSelected = areAllEnabledChannelsSelected(selectedIds, channels)
  const selectedSet = new Set(selectedIds)
  const allDisabled = disabled || enabledCount === 0 || allSelected
  const clearDisabled = disabled || selectedIds.length === 0

  return (
    <section aria-label="通知渠道选择" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-sm font-medium text-foreground">通知渠道</h3>
          <p className="text-xs text-muted-foreground">
            已选 {selectedIds.length} 个 · 可用 {enabledCount} 个
          </p>
        </div>
        {!loading && !failed && channels.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={allDisabled || undefined}
              className={cn('touch-manipulation', allDisabled && 'cursor-not-allowed opacity-50')}
              onClick={() => {
                if (allDisabled) return
                onChange(enabledIds)
              }}
            >
              全选已启用
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={clearDisabled || undefined}
              className={cn('touch-manipulation', clearDisabled && 'cursor-not-allowed opacity-50')}
              onClick={() => {
                if (clearDisabled) return
                onChange([])
              }}
            >
              清空选择
            </Button>
          </div>
        )}
      </div>

      {failed ? (
        <QueryErrorState
          variant="compact"
          title="通知渠道加载失败。"
          description="请检查网络后重试。"
          onRetry={onRetry}
          retrying={retrying}
        />
      ) : loading ? (
        <ChannelListSkeleton />
      ) : channels.length === 0 ? (
        <div
          role="status"
          className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-xs leading-relaxed text-muted-foreground"
        >
          还没有通知渠道。请先到通知设置中创建渠道，再回来手动触发。
        </div>
      ) : (
        <div className="space-y-2">
          {enabledCount === 0 && (
            <div
              role="status"
              className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground"
            >
              没有已启用的通知渠道。请先到通知设置中启用至少一个渠道，再手动触发。
            </div>
          )}
          <ul aria-busy={disabled || undefined} className="space-y-1.5">
            {channels.map((channel) => {
              const checked = selectedSet.has(channel.id)
              const selectable = channel.enabled
              return (
                <li
                  key={channel.id}
                  className={cn(
                    'flex items-start gap-2.5 rounded-lg border border-border/60 p-2.5 transition-colors',
                    !selectable && 'bg-muted/25',
                    checked && selectable && 'border-primary/40 bg-primary/5',
                  )}
                >
                  <Checkbox
                    id={`manual-channel-${channel.id}`}
                    checked={checked}
                    disabled={!selectable}
                    aria-disabled={disabled || !selectable || undefined}
                    className="mt-0.5"
                    onCheckedChange={(value) => {
                      if (disabled || !selectable) return
                      onChange(toggleManualChannelId(selectedIds, channel.id, value === true))
                    }}
                  />
                  <label
                    htmlFor={`manual-channel-${channel.id}`}
                    className={cn(
                      'flex min-w-0 flex-1 flex-col gap-0.5',
                      selectable && !disabled ? 'cursor-pointer' : 'cursor-not-allowed',
                      !selectable && 'opacity-70',
                    )}
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <NotificationChannelBadge type={channel.type} />
                      <span className="min-w-0 text-sm font-medium wrap-anywhere text-foreground">
                        {channel.name}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">#{channel.id}</span>
                      {!selectable && (
                        <Badge variant="secondary" className="border-transparent">
                          已停用
                        </Badge>
                      )}
                    </span>
                    <span className="text-[11px] leading-snug wrap-anywhere text-muted-foreground">
                      凭据摘要 {channel.hint}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            已停用的渠道不可选择；后台新增或变更的渠道不会自动选入，只会按你明确勾选的渠道生成预览。
          </p>
        </div>
      )}
    </section>
  )
}
