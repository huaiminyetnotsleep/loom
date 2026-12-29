import type { KeyboardEvent } from 'react'
import type { NotificationContent } from '@loom/contracts/notifications'
import type {
  ManualNotificationPreviewChannelDto,
  ManualNotificationPreviewDto,
} from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { NotificationChannelBadge } from '@/components/notifications/NotificationChannelBadge'
import { describeEffectiveTimeZone } from '@/components/system-settings/time-zone-options'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { explainManualSkipReason, resolvePreviewChannel } from './manual-notification-selection'

export interface ManualPreviewViewProps {
  preview: ManualNotificationPreviewDto
  systemTimeZone: EffectiveTimeZone | null
  activeChannelId: number | null
  onActiveChannelChange: (channelId: number) => void
}

function ChannelIdentity({
  channel,
}: {
  channel: Pick<ManualNotificationPreviewChannelDto, 'id' | 'type' | 'name' | 'hint'>
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <NotificationChannelBadge type={channel.type} />
      <span className="min-w-0 text-sm font-medium wrap-anywhere text-foreground">
        {channel.name}
      </span>
      <span className="font-mono text-xs text-muted-foreground">#{channel.id}</span>
    </div>
  )
}

function PreviewContentBody({ content }: { content: NotificationContent }) {
  return (
    <div className="space-y-2.5">
      <p className="text-sm leading-relaxed font-semibold wrap-anywhere whitespace-pre-wrap text-foreground">
        {content.title}
      </p>
      {content.lines.length > 0 && (
        <div className="space-y-1">
          {content.lines.map((line, index) => (
            <p
              key={`${index}-${line.slice(0, 24)}`}
              className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground/90"
            >
              {line}
            </p>
          ))}
        </div>
      )}
      {content.url !== undefined && content.url !== null && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground/80">链接：</span>
          <span className="font-mono wrap-anywhere break-all text-foreground/90">
            {content.url}
          </span>
        </p>
      )}
    </div>
  )
}

/**
 * 只读预览区：按服务端返回的每个渠道内容原样以纯文本展示（不渲染 HTML、不加载外部资源、
 * 不把链接变成可点击导航）；多渠道分渠道切换，单渠道直接展示并保持简洁；
 * 同时标注真实目标当地日期、命中数与系统时区，以及跳过/无待办说明。
 */
export function ManualPreviewView({
  preview,
  systemTimeZone,
  activeChannelId,
  onActiveChannelChange,
}: ManualPreviewViewProps) {
  const timeZoneText = describeEffectiveTimeZone(systemTimeZone) ?? '暂不可用（以服务端判定为准）'
  const isDigest = preview.task_type === 'manual_domain_expiry_reminder'
  const hasContent = preview.channels.every((channel) => channel.content !== null)
  const activeChannel = resolvePreviewChannel(preview, activeChannelId)
  const activeContent = activeChannel?.content ?? null
  const multiChannel = preview.channels.length > 1
  const skipExplanation =
    preview.skip_reason === null
      ? null
      : explainManualSkipReason(preview.skip_reason, preview.target_local_date)

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = preview.channels.length
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % count
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + count) % count
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = count - 1
    if (nextIndex === null) return
    event.preventDefault()
    const nextChannel = preview.channels[nextIndex]
    if (nextChannel === undefined) return
    onActiveChannelChange(nextChannel.id)
    const tablist = event.currentTarget.closest('[role="tablist"]')
    const tabs = tablist?.querySelectorAll<HTMLElement>('[role="tab"]')
    tabs?.[nextIndex]?.focus()
  }

  return (
    <section aria-label="通知预览" className="space-y-3">
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-foreground">通知预览</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          以下内容由服务端按各渠道的消息预算生成，仅以纯文本展示；预览只读，不会发送消息。
        </p>
      </div>

      <dl className="grid gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5 text-xs sm:grid-cols-2">
        <div className="min-w-0 space-y-0.5">
          <dt className="text-muted-foreground">系统时区</dt>
          <dd className="leading-relaxed wrap-anywhere text-foreground/90">
            {timeZoneText}
            {!isDigest && (
              <span className="block text-muted-foreground">
                测试通知不按日期统计，不使用目标日期或浏览器时区。
              </span>
            )}
          </dd>
        </div>
        {isDigest ? (
          <>
            <div className="min-w-0 space-y-0.5">
              <dt className="text-muted-foreground">目标当地日期</dt>
              <dd className="font-medium text-foreground/90 tabular-nums">
                {preview.target_local_date === null ? (
                  '—'
                ) : (
                  <time dateTime={preview.target_local_date}>{preview.target_local_date}</time>
                )}
              </dd>
            </div>
            <div className="min-w-0 space-y-0.5">
              <dt className="text-muted-foreground">命中到期域名</dt>
              <dd className="font-medium text-foreground/90 tabular-nums">
                {preview.domain_count === null ? '—' : `${preview.domain_count} 个`}
              </dd>
            </div>
            {preview.target_local_date === null && preview.skip_reason === 'disabled' && (
              <p className="text-muted-foreground sm:col-span-2">
                通知总开关已关闭，服务端未计算目标日期与命中数。
              </p>
            )}
          </>
        ) : null}
      </dl>

      {skipExplanation !== null && (
        <div
          role="note"
          className="space-y-1 rounded-lg border border-status-warn/30 bg-status-warn-soft/60 px-3 py-2.5 text-xs leading-relaxed text-foreground/90"
        >
          <p className="text-sm font-medium wrap-anywhere">{skipExplanation.title}</p>
          <p className="wrap-anywhere">{skipExplanation.description}</p>
          <p className="wrap-anywhere text-muted-foreground">{skipExplanation.logOutcome}</p>
        </div>
      )}

      {hasContent ? (
        <div className="space-y-2.5">
          {multiChannel ? (
            <div
              role="tablist"
              aria-label="切换预览渠道"
              className="flex flex-wrap gap-1.5 rounded-lg border border-border/60 bg-muted/20 p-1.5"
            >
              {preview.channels.map((channel, index) => {
                const selected = activeChannel?.id === channel.id
                return (
                  <Button
                    key={channel.id}
                    id={`manual-preview-tab-${channel.id}`}
                    type="button"
                    role="tab"
                    size="sm"
                    variant={selected ? 'secondary' : 'ghost'}
                    aria-selected={selected}
                    aria-controls="manual-preview-panel"
                    tabIndex={selected ? 0 : -1}
                    className={cn(
                      'h-auto min-h-8 max-w-full justify-start gap-1.5 whitespace-normal px-2 py-1 text-left',
                      selected && 'ring-1 ring-border',
                    )}
                    onClick={() => onActiveChannelChange(channel.id)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                  >
                    <NotificationChannelBadge type={channel.type} />
                    <span className="min-w-0 text-xs font-medium wrap-anywhere">
                      {channel.name}
                    </span>
                  </Button>
                )
              })}
            </div>
          ) : null}

          {activeChannel !== null && activeContent !== null && (
            <div
              id="manual-preview-panel"
              role="tabpanel"
              aria-labelledby={multiChannel ? `manual-preview-tab-${activeChannel.id}` : undefined}
              className="space-y-2.5 rounded-lg border border-border/60 bg-background/70 p-3"
            >
              <div className="space-y-1 border-b border-border/50 pb-2">
                <ChannelIdentity channel={activeChannel} />
                <p className="text-[11px] leading-snug wrap-anywhere text-muted-foreground">
                  凭据 {activeChannel.hint}
                  {multiChannel ? '；不同渠道的消息预算与排版可能不同，请逐一切换查看。' : ''}
                </p>
              </div>
              <PreviewContentBody content={activeContent} />
            </div>
          )}
          {multiChannel && (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              共 {preview.channels.length} 个渠道；已发送不代表消息已送达，实际送达以接收端为准。
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border border-border/60 bg-background/70 p-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {skipExplanation !== null
              ? '以下渠道在本次确认后不会收到任何消息：'
              : '本次预览没有可展示的渠道内容。'}
          </p>
          {preview.channels.length > 0 && (
            <ul className="space-y-1.5">
              {preview.channels.map((channel) => (
                <li key={channel.id} className="min-w-0 rounded-md bg-muted/30 px-2.5 py-1.5">
                  <ChannelIdentity channel={channel} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        目标日期、命中数、系统时区与渠道内容均由服务端判定；不发送浏览器时区，也不加载外部内容。
      </p>
    </section>
  )
}
