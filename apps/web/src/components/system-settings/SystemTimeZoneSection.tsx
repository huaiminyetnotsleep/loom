import { useState, type FormEvent } from 'react'
import { parseTimeZoneSetting, type EffectiveTimeZone } from '@loom/contracts/time-zone'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { cn } from '@/lib/utils'
import { SystemTimeZoneClock } from './SystemTimeZoneClock'
import {
  describeSystemSettingsLoadError,
  describeSystemSettingsRefreshError,
  type SystemSettingsErrorKind,
  type SystemSettingsRefreshErrorKind,
} from './system-settings-errors'
import { deriveSystemTimeZoneView, type SystemSettingsLoadStatus } from './system-time-zone-view'
import { describeEffectiveTimeZone, formatUtcOffset } from './time-zone-options'
import { TimeZonePicker } from './TimeZonePicker'

export interface SystemTimeZoneSectionProps {
  status: SystemSettingsLoadStatus
  timeZone: EffectiveTimeZone | null
  errorKind: SystemSettingsErrorKind | null
  /** 有缓存但后台刷新失败的原因；保留上次成功值并明确标注未刷新。 */
  refreshErrorKind: SystemSettingsRefreshErrorKind | null
  retrying: boolean
  onRetry: () => void
  saving: boolean
  saveError: string | null
  /** 保存成功返回 true（清空草稿）；失败或重复提交返回 false（保留草稿）。 */
  onSave: (selection: string) => Promise<boolean>
}

export interface SystemTimeZoneSectionContentProps {
  status: SystemSettingsLoadStatus
  timeZone: EffectiveTimeZone | null
  errorKind: SystemSettingsErrorKind | null
  refreshErrorKind: SystemSettingsRefreshErrorKind | null
  /** 用户尚未保存的草稿选择；null 表示无草稿。 */
  draft: string | null
  retrying: boolean
  onRetry: () => void
  saving: boolean
  saveError: string | null
  savedNotice: boolean
  onValueChange: (value: string) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

function SystemTimeZoneSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-5">
      <p className="sr-only">加载中…</p>
      <div className="space-y-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-full sm:w-96" />
        <Skeleton className="h-3 w-72 max-w-full" />
      </div>
      <div className="space-y-2 rounded-lg border border-border/60 px-4 py-3">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-8 w-56 max-w-full" />
        <Skeleton className="h-3 w-64 max-w-full" />
      </div>
      <div className="flex justify-end">
        <Skeleton className="h-8 w-24" />
      </div>
    </div>
  )
}

function NoticeBox({
  tone = 'neutral',
  role,
  title,
  children,
}: {
  tone?: 'neutral' | 'destructive'
  role?: 'alert' | 'status'
  title: string
  children: string
}) {
  return (
    <div
      role={role}
      className={cn(
        'space-y-0.5 rounded-lg border px-3 py-2',
        tone === 'destructive'
          ? 'border-destructive/15 bg-destructive/5 dark:border-destructive/20 dark:bg-destructive/10'
          : 'border-border/60 bg-muted/40',
      )}
    >
      <p className="text-xs leading-5 font-medium break-words text-foreground">{title}</p>
      <p className="text-xs leading-5 break-words text-muted-foreground">{children}</p>
    </div>
  )
}

/**
 * 时区设置区展示层：由草稿、加载状态与保存状态派生全部界面，不持有状态。
 * 抽成独立组件便于直接验证旧值显示、损坏修复、草稿预览与保存状态文案。
 */
export function SystemTimeZoneSectionContent({
  status,
  timeZone,
  errorKind,
  refreshErrorKind,
  draft,
  retrying,
  onRetry,
  saving,
  saveError,
  savedNotice,
  onValueChange,
  onSubmit,
}: SystemTimeZoneSectionContentProps) {
  const view = deriveSystemTimeZoneView({ status, timeZone, errorKind, draft })
  const previewDescription = view.previewZone ? describeEffectiveTimeZone(view.previewZone) : null
  const loadError =
    status === 'error' && errorKind !== null ? describeSystemSettingsLoadError(errorKind) : null
  const refreshErrorDescription =
    refreshErrorKind === null ? null : describeSystemSettingsRefreshError(refreshErrorKind)

  return (
    <Card className="rounded-xl">
      <CardHeader>
        <CardTitle>系统时区</CardTitle>
        <CardDescription>设置全站共享的系统时区，用于日期与时间相关功能。</CardDescription>
      </CardHeader>
      <CardContent>
        {view.mode === 'loading' ? (
          <SystemTimeZoneSkeleton />
        ) : view.mode === 'unavailable' ? (
          <QueryErrorState
            title={loadError?.title ?? '系统时区加载失败。'}
            description={loadError?.description}
            onRetry={onRetry}
            retrying={retrying}
          />
        ) : (
          <form onSubmit={onSubmit} className="space-y-5" noValidate>
            {view.mode === 'repair' && (
              <NoticeBox
                key="repair-notice"
                tone="destructive"
                role="alert"
                title="系统时区设置已损坏。"
              >
                请重新选择一个有效的时区并保存，以修复系统时区设置。
              </NoticeBox>
            )}
            {view.hasLegacyOffset && view.legacyOffsetMinutes !== null && (
              <NoticeBox
                key="legacy-notice"
                role="status"
                title="当前是旧版固定偏移设置，尚未对应到具体地区。"
              >
                {`当前展示 ${formatUtcOffset(view.legacyOffsetMinutes)}，请重新选择地区时区并保存，以升级为地区时区。`}
              </NoticeBox>
            )}
            {view.unsupportedSavedZone && view.savedZoneName !== null && (
              <NoticeBox
                key="unsupported-notice"
                tone="destructive"
                role="alert"
                title="当前浏览器无法识别已保存的时区。"
              >
                {`已保存的时区 ${view.savedZoneName} 无法识别，设置未被修改。请重新选择有效时区并保存。`}
              </NoticeBox>
            )}
            {refreshErrorKind !== null && refreshErrorDescription !== null && (
              <QueryErrorState
                key="refresh-error"
                variant="compact"
                title="未能刷新系统时区。"
                description={refreshErrorDescription}
                onRetry={onRetry}
                retrying={retrying}
              />
            )}

            <div key="time-zone-field" className="space-y-1.5">
              <Label htmlFor="system-time-zone">系统时区</Label>
              <TimeZonePicker
                id="system-time-zone"
                value={view.pickerValue}
                onValueChange={onValueChange}
                configuredTimeZone={timeZone}
                disabled={saving}
                placeholder={view.placeholder}
                ariaLabel="系统时区"
                ariaDescribedBy="system-time-zone-note"
                className="h-10 w-full justify-between sm:h-8 sm:w-96"
                contentClassName="w-[min(28rem,calc(100vw-2rem))]"
              />
              <p
                id="system-time-zone-note"
                className="text-xs leading-relaxed text-muted-foreground"
              >
                用于到期提醒、日期统计和界面时间显示，所有登录用户共享此设置；保存后生效。
              </p>
            </div>

            <div
              key="time-zone-preview"
              className="space-y-2 rounded-lg border border-border/60 bg-muted/30 px-4 py-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">当前时间预览</p>
                {view.previewIsDraft && (
                  <span className="rounded-md border border-border/60 bg-background px-2 py-0.5 text-xs text-muted-foreground">
                    预览（保存后生效）
                  </span>
                )}
              </div>
              {view.previewZone ? (
                <>
                  <SystemTimeZoneClock key={view.previewKey} timeZone={view.previewZone} />
                  {previewDescription && (
                    <p className="text-xs leading-relaxed break-words text-muted-foreground">
                      {previewDescription}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {view.unsupportedSavedZone
                    ? '当前浏览器无法识别已保存的时区，无法显示时间；请选择有效时区。'
                    : '选择时区后显示时间预览。'}
                </p>
              )}
            </div>

            <div
              key="time-zone-footer"
              className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end"
            >
              <div className="min-h-5 flex-1 text-sm">
                {saving ? (
                  <p role="status" className="text-muted-foreground">
                    保存中…
                  </p>
                ) : saveError ? (
                  <p role="alert" className="text-destructive">
                    {saveError}
                  </p>
                ) : savedNotice && refreshErrorKind === null ? (
                  <p
                    role="status"
                    aria-live="polite"
                    className="text-emerald-600 dark:text-emerald-400"
                  >
                    系统时区已保存
                  </p>
                ) : null}
              </div>
              <Button
                type="submit"
                aria-disabled={saving || !view.canSave || undefined}
                className={cn(
                  'h-10 w-full sm:h-8 sm:w-auto',
                  (saving || !view.canSave) && 'cursor-not-allowed opacity-50',
                )}
              >
                {saving ? '保存中…' : '保存设置'}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * 系统时区设置区：管理未保存草稿与保存成功提示，
 * 草稿在保存成功前不写回共享生效值，保存失败时保留草稿便于重试。
 */
export function SystemTimeZoneSection({
  status,
  timeZone,
  errorKind,
  refreshErrorKind,
  retrying,
  onRetry,
  saving,
  saveError,
  onSave,
}: SystemTimeZoneSectionProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)

  const handleValueChange = (next: string) => {
    if (saving) return
    setSavedNotice(false)
    setDraft(next)
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving || draft === null || parseTimeZoneSetting(draft) === null) return
    setSavedNotice(false)
    void onSave(draft).then((saved) => {
      if (!saved) return
      setDraft(null)
      setSavedNotice(true)
    })
  }

  return (
    <SystemTimeZoneSectionContent
      status={status}
      timeZone={timeZone}
      errorKind={errorKind}
      refreshErrorKind={refreshErrorKind}
      draft={draft}
      retrying={retrying}
      onRetry={onRetry}
      saving={saving}
      saveError={saveError}
      savedNotice={savedNotice}
      onValueChange={handleValueChange}
      onSubmit={handleSubmit}
    />
  )
}
