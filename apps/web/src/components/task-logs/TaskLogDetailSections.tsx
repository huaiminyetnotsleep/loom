import type { TaskLogChannelResult, TaskLogResult, TaskLogStep } from '@loom/contracts/task-logs'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { TaskLogResultBadge } from './TaskLogResultBadge'
import { taskLogErrorLabel, taskLogReasonLabel, taskLogStepLabel } from './task-log-labels'
import { describeTaskLogChannel, describeTaskLogStepStats } from './task-log-summary'

export interface TaskLogStepsSectionProps {
  steps: TaskLogStep[] | null
}

/** 自动任务的真实执行步骤：按记录顺序展示名称、结果、脱敏原因与有界统计。 */
export function TaskLogStepsSection({ steps }: TaskLogStepsSectionProps) {
  return (
    <section aria-label="执行步骤" className="mt-4 border-t border-border/50 pt-3">
      <h3 className="text-sm font-medium text-muted-foreground">执行步骤</h3>
      {steps === null ? (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">未记录步骤明细。</p>
      ) : (
        <ol className="mt-2 space-y-2.5">
          {steps.map((step, index) => {
            const stats = describeTaskLogStepStats(step.name, step.stats)
            const errorLabel = taskLogErrorLabel(step.error_code)
            const reasonLabel = taskLogReasonLabel(step.reason_code)
            const skipped = step.result === 'skipped'
            return (
              <li key={step.name} className="rounded-lg border border-border/60 bg-muted/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-xs text-muted-foreground tabular-nums">{index + 1}</span>
                    <h4 className="min-w-0 text-sm leading-snug font-medium wrap-anywhere text-foreground">
                      {taskLogStepLabel(step.name)}
                    </h4>
                  </div>
                  <TaskLogResultBadge result={step.result} />
                </div>

                {(errorLabel !== null || step.result === 'failed') && (
                  <p className="mt-1.5 text-xs leading-relaxed wrap-anywhere text-status-danger">
                    错误原因：{errorLabel ?? '未记录错误原因'}
                  </p>
                )}
                {(reasonLabel !== null || skipped) && (
                  <p className="mt-1.5 text-xs leading-relaxed wrap-anywhere text-muted-foreground">
                    {`${skipped ? '跳过原因' : '说明'}：${reasonLabel ?? (skipped ? '未记录跳过原因' : '未记录说明')}`}
                  </p>
                )}

                {stats.length === 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">未记录统计</p>
                ) : (
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
                    {stats.map((item) => (
                      <div key={item.key} className="min-w-0">
                        <dt className="text-xs text-muted-foreground">{item.label}</dt>
                        <dd className="text-sm font-medium text-foreground tabular-nums">
                          {item.value}
                        </dd>
                        {item.hint !== undefined && (
                          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                            {item.hint}
                          </p>
                        )}
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

export interface TaskLogChannelsSectionProps {
  channels: TaskLogChannelResult[] | null
  result: TaskLogResult
}

/** 手动任务的各渠道发送结果：只显示渠道类型、编号、状态与脱敏错误。 */
export function TaskLogChannelsSection({ channels, result }: TaskLogChannelsSectionProps) {
  const resultPending = result === 'running' || result === 'unknown'
  return (
    <section aria-label="渠道发送结果" className="mt-4 border-t border-border/50 pt-3">
      <h3 className="text-sm font-medium text-muted-foreground">渠道发送结果</h3>
      {channels === null ? (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {resultPending
            ? '未记录渠道明细，可能任务仍在执行或尚未进入发送阶段。'
            : '未记录渠道明细。'}
        </p>
      ) : (
        <>
          <ul className="mt-2 space-y-2">
            {channels.map((channel) => {
              const description = describeTaskLogChannel(channel)
              const sent = channel.status === 'sent'
              return (
                <li
                  key={channel.channel_id}
                  className="rounded-lg border border-border/60 bg-muted/20 p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium wrap-anywhere text-foreground">
                        {description.typeLabel}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {description.idLabel}
                      </span>
                    </div>
                    <Badge
                      variant="secondary"
                      className={cn(
                        'border-transparent',
                        sent
                          ? 'bg-status-ok-soft text-status-ok'
                          : 'bg-status-danger-soft text-status-danger',
                      )}
                    >
                      {description.statusLabel}
                    </Badge>
                  </div>
                  {description.errorLabel !== null && (
                    <p className="mt-1.5 text-xs leading-relaxed wrap-anywhere text-status-danger">
                      错误原因：{description.errorLabel}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            仅显示渠道类型与编号；已发送不代表消息已送达。
          </p>
        </>
      )}
    </section>
  )
}
