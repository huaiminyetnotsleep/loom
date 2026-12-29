import { useEffect, useState } from 'react'
import type {
  NotificationSettings,
  NotificationSettingsUpdateInput,
} from '@loom/contracts/notifications'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { SystemTimeZoneError } from '@/components/system-settings/SystemTimeZoneError'
import { SystemTimeZoneRefreshError } from '@/components/system-settings/SystemTimeZoneRefreshError'
import { describeEffectiveTimeZone } from '@/components/system-settings/time-zone-options'
import type { SystemTimeZoneState } from '@/components/system-settings/use-system-settings'
import { paths } from '@/routes/paths'
import { cn } from '@/lib/utils'
import {
  NOTIFICATION_CATEGORY_KEYS,
  NOTIFICATION_CATEGORY_LABELS,
  buildSettingsSaveInput,
  initialSettingsFormValues,
  isLegacyReminderTime,
  reminderTimeLabel,
  reminderTimeOptions,
  settingsClientContext,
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
 * 保存中只拦截会展开下拉、触发 Radix typeahead 改值或通过按钮默认行为提交的按键；
 * Tab / Shift+Tab 以及其他导航快捷键放行，保留焦点与键盘导航。
 */
function blocksTimeSelectKeyWhileSaving(event: React.KeyboardEvent<HTMLButtonElement>): boolean {
  if (event.key === 'Tab') return false
  if (
    event.key === 'Enter' ||
    event.key === ' ' ||
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown'
  ) {
    return true
  }
  const hasModifier = event.ctrlKey || event.altKey || event.metaKey
  return !hasModifier && event.key.length === 1
}

/**
 * 提醒设置：总开关、每天提醒时间（整点下拉，显示系统生效时区或旧版固定偏移，可前往系统设置）、
 * 关键操作通知的四个分类开关。旧版分钟值保留原样显示并可继续保存，不自动舍入。
 * 保存时只发送设置与 siteUrl，不再发送浏览器时区偏移。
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
  const [timeSelectOpen, setTimeSelectOpen] = useState(false)

  useEffect(() => {
    if (saving) setTimeSelectOpen(false)
  }, [saving])

  const serverValues = initialSettingsFormValues(settings)
  const values = draft ?? serverValues
  const timezoneNote = reminderTimeZoneNote(systemTimeZone)
  const timeOptions = reminderTimeOptions(settings?.reminderTime)
  const selectedTimeLabel =
    timeOptions.find((option) => option.value === values.reminderTime)?.label ??
    reminderTimeLabel(values.reminderTime)
  const legacyReminderTime = isLegacyReminderTime(values.reminderTime)
  const reminderTimeDescribedBy = [
    'notification-reminder-time-note',
    'notification-reminder-time-scan-note',
    legacyReminderTime ? 'notification-reminder-time-legacy-note' : null,
  ]
    .filter(Boolean)
    .join(' ')

  const update = (
    updater: (prev: NotificationSettingsFormValues) => NotificationSettingsFormValues,
  ) => {
    if (saving) return
    setDraft((prev) => updater(prev ?? serverValues))
  }

  const setCategory = (key: NotificationCategoryKey, checked: boolean) => {
    update((prev) => ({ ...prev, categories: { ...prev.categories, [key]: checked } }))
  }

  const blockWhileSaving = (event: { preventDefault: () => void }) => {
    if (saving) event.preventDefault()
  }

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return
    setTimeSelectOpen(false)
    void onSave(buildSettingsSaveInput(values, settingsClientContext())).then((saved) => {
      if (!saved) return
      // 保存成功后回到服务端最新值（已重新获取），失败时保留草稿便于修改重试。
      setDraft(null)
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
                <SystemTimeZoneRefreshError
                  refreshErrorKind={systemTimeZone.refreshErrorKind}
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
                <Select
                  value={values.reminderTime}
                  open={saving ? false : timeSelectOpen}
                  onOpenChange={(nextOpen) => {
                    if (saving) return
                    setTimeSelectOpen(nextOpen)
                  }}
                  onValueChange={(value) => {
                    if (saving) return
                    update((prev) => ({ ...prev, reminderTime: value }))
                  }}
                >
                  <SelectTrigger
                    id="notification-reminder-time"
                    aria-describedby={reminderTimeDescribedBy}
                    aria-disabled={saving || undefined}
                    className={cn('h-10 w-40 sm:h-8', saving && 'opacity-50')}
                    onClick={blockWhileSaving}
                    onKeyDown={(event) => {
                      if (saving && blocksTimeSelectKeyWhileSaving(event)) event.preventDefault()
                    }}
                    onPointerDown={blockWhileSaving}
                  >
                    <SelectValue>{selectedTimeLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {timeOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
                <p
                  id="notification-reminder-time-scan-note"
                  className="text-xs leading-relaxed text-muted-foreground"
                >
                  {
                    '后台在每个 UTC 整点扫描一次，提醒时间按系统时区解释。整小时偏移时区的整点会在对应 UTC 整点发出；非整小时偏移（如 UTC+5:30、UTC+5:45）或旧版分钟值在目标时刻后的首次扫描提醒，通常可能等待不足一小时。'
                  }
                </p>
                {legacyReminderTime && (
                  <p
                    id="notification-reminder-time-legacy-note"
                    className="text-xs leading-relaxed text-muted-foreground"
                  >
                    {`当前为旧版分钟值 ${values.reminderTime}，保持不改即可继续使用；也可以改选整点。`}
                  </p>
                )}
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
