import { useRef, useState } from 'react'
import type {
  NotificationSettings,
  NotificationSettingsUpdateInput,
} from '@loom/contracts/notifications'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { SystemTimeZoneError } from '@/components/system-settings/SystemTimeZoneError'
import { describeSystemSettingsRefreshError } from '@/components/system-settings/system-settings-errors'
import { describeEffectiveTimeZone } from '@/components/system-settings/time-zone-options'
import type { SystemTimeZoneState } from '@/components/system-settings/use-system-settings'
import { paths } from '@/routes/paths'
import { cn } from '@/lib/utils'
import {
  NOTIFICATION_CATEGORY_KEYS,
  NOTIFICATION_CATEGORY_LABELS,
  buildSettingsSaveInput,
  initialSettingsFormValues,
  settingsClientContext,
  validateReminderTime,
  type NotificationCategoryKey,
  type NotificationSettingsFormValues,
} from './notification-settings'

export interface NotificationSettingsSectionProps {
  settings: NotificationSettings | undefined
  loading: boolean
  failed: boolean
  retrying: boolean
  onRetry: () => void
  saving: boolean
  /** 保存成功返回 true（本地草稿清空）；失败或重复提交返回 false（保留草稿）。 */
  onSave: (input: NotificationSettingsUpdateInput) => Promise<boolean>
  /** 系统生效时区状态：提醒时间按它解释，后台刷新失败保留上次同步值并提示。 */
  systemTimeZone: SystemTimeZoneState
}

function NotificationSettingsSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-5">
      <p className="sr-only">加载中…</p>
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-3 w-52 max-w-full" />
        </div>
        <Skeleton className="h-[18.4px] w-8 shrink-0 rounded-full" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-36 max-w-full" />
        <Skeleton className="h-3 w-64 max-w-full" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-24" />
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: 4 }, (_, index) => (
            <div
              key={index}
              className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2"
            >
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-[18.4px] w-8 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex justify-end">
        <Skeleton className="h-8 w-24" />
      </div>
    </div>
  )
}

function reminderTimeZoneNote(systemTimeZone: SystemTimeZoneState): string {
  if (systemTimeZone.status === 'loading') return '正在读取系统时区…'
  if (systemTimeZone.status === 'error') return '暂时无法读取系统时区，无法显示提醒所用地区与偏移。'
  if (systemTimeZone.timeZone === null) return '无法识别系统时区。'
  const description = describeEffectiveTimeZone(systemTimeZone.timeZone)
  return description === null ? '无法识别系统时区。' : `按系统时区 ${description} 计算。`
}

/**
 * 提醒设置：总开关、每天提醒时间（显示系统生效时区或旧版固定偏移，可前往系统设置）、
 * 关键操作通知的四个分类开关。保存时只发送设置与 siteUrl，不再发送浏览器时区偏移。
 * 系统时区加载失败或后台刷新失败只提示对应状态，不清空正在编辑的草稿，也不影响渠道区。
 */
export function NotificationSettingsSection({
  settings,
  loading,
  failed,
  retrying,
  onRetry,
  saving,
  onSave,
  systemTimeZone,
}: NotificationSettingsSectionProps) {
  // 草稿为 null 时直接展示服务端当前值；用户改动后保留草稿，后台刷新或时区状态变化不会覆盖正在编辑的内容。
  const [draft, setDraft] = useState<NotificationSettingsFormValues | null>(null)
  const [reminderError, setReminderError] = useState<string | null>(null)
  const reminderInputRef = useRef<HTMLInputElement | null>(null)

  const serverValues = initialSettingsFormValues(settings)
  const values = draft ?? serverValues
  const timezoneNote = reminderTimeZoneNote(systemTimeZone)

  const update = (
    updater: (prev: NotificationSettingsFormValues) => NotificationSettingsFormValues,
  ) => {
    if (saving) return
    setDraft((prev) => updater(prev ?? serverValues))
  }

  const setCategory = (key: NotificationCategoryKey, checked: boolean) => {
    update((prev) => ({ ...prev, categories: { ...prev.categories, [key]: checked } }))
  }

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return
    const error = validateReminderTime(values.reminderTime)
    setReminderError(error)
    if (error) {
      reminderInputRef.current?.focus()
      return
    }
    void onSave(buildSettingsSaveInput(values, settingsClientContext())).then((saved) => {
      if (!saved) return
      // 保存成功后回到服务端最新值（已重新获取），失败时保留草稿便于修改重试。
      setDraft(null)
      setReminderError(null)
    })
  }

  return (
    <Card className="rounded-xl">
      <CardHeader>
        <CardTitle>提醒设置</CardTitle>
        <CardDescription>每天按设定时间发送域名到期提醒，关键操作发生时即时通知。</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {failed ? (
          <QueryErrorState
            title="通知设置加载失败。"
            description="请检查网络后重试。"
            onRetry={onRetry}
            retrying={retrying}
          />
        ) : loading ? (
          <NotificationSettingsSkeleton />
        ) : (
          <>
            {systemTimeZone.status === 'error' && (
              <SystemTimeZoneError
                errorKind={systemTimeZone.errorKind}
                onRetry={systemTimeZone.retry}
                retrying={systemTimeZone.retrying}
              />
            )}
            {systemTimeZone.status === 'ready' &&
              systemTimeZone.stale &&
              systemTimeZone.refreshErrorKind !== null && (
                <QueryErrorState
                  variant="compact"
                  title="未能刷新系统时区。"
                  description={describeSystemSettingsRefreshError(systemTimeZone.refreshErrorKind)}
                  onRetry={systemTimeZone.retry}
                  retrying={systemTimeZone.retrying}
                />
              )}
            <form onSubmit={submit} className="space-y-5" noValidate>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="notification-settings-enabled">启用通知</Label>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    关闭后不会发送到期提醒和关键操作通知，渠道配置会保留。
                  </p>
                </div>
                <Switch
                  id="notification-settings-enabled"
                  checked={values.enabled}
                  aria-disabled={saving || undefined}
                  className={cn('mt-0.5', saving && 'opacity-50')}
                  onCheckedChange={(checked) => update((prev) => ({ ...prev, enabled: checked }))}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="notification-reminder-time">每天提醒时间</Label>
                <Input
                  id="notification-reminder-time"
                  ref={reminderInputRef}
                  type="time"
                  value={values.reminderTime}
                  readOnly={saving}
                  aria-invalid={reminderError ? true : undefined}
                  aria-describedby={
                    reminderError
                      ? 'notification-reminder-time-note notification-reminder-time-error'
                      : 'notification-reminder-time-note'
                  }
                  onChange={(event) => {
                    const next = event.target.value
                    setReminderError(null)
                    update((prev) => ({ ...prev, reminderTime: next }))
                  }}
                  className="h-10 w-40 sm:h-8"
                />
                {reminderError && (
                  <p id="notification-reminder-time-error" className="text-sm text-destructive">
                    {reminderError}
                  </p>
                )}
                <div
                  id="notification-reminder-time-note"
                  className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-relaxed text-muted-foreground"
                >
                  <span>{timezoneNote}</span>
                  <a
                    href={paths.systemSettings}
                    className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
                  >
                    前往系统设置
                  </a>
                </div>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm leading-none font-medium">关键操作通知</legend>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  发生以下操作时立即通过已启用的渠道发送通知。
                </p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {NOTIFICATION_CATEGORY_KEYS.map((key) => (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2"
                    >
                      <Label htmlFor={`notification-category-${key}`} className="font-normal">
                        {NOTIFICATION_CATEGORY_LABELS[key]}
                      </Label>
                      <Switch
                        id={`notification-category-${key}`}
                        checked={values.categories[key]}
                        aria-disabled={saving || undefined}
                        className={cn(saving && 'opacity-50')}
                        onCheckedChange={(checked) => setCategory(key, checked)}
                      />
                    </div>
                  ))}
                </div>
              </fieldset>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  aria-disabled={saving || undefined}
                  className={cn('h-10 w-full sm:h-8 sm:w-auto', saving && 'opacity-50')}
                >
                  {saving ? '保存中…' : '保存设置'}
                </Button>
              </div>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  )
}
