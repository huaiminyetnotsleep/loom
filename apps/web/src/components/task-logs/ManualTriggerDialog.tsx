import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LoaderCircle } from 'lucide-react'
import type { NotificationChannelDto } from '@loom/contracts/notifications'
import type { ManualNotificationTaskType, TaskLogDetailDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { listNotificationChannels, notificationChannelsQueryKey } from '@/api/notifications'
import { useDialogSessionKey } from '@/components/notifications/notification-dialog-session'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { ManualChannelPicker } from './ManualChannelPicker'
import { ManualExecutionResult } from './ManualExecutionResult'
import { ManualPreviewView } from './ManualPreviewView'
import {
  DEFAULT_MANUAL_TASK_TYPE,
  MANUAL_NOTIFICATION_INDEPENDENCE_NOTE,
  MANUAL_TASK_TYPE_OPTIONS,
  detectBackgroundChannelChange,
  isPreviewForSelection,
  pruneSelectedChannelIds,
  sortManualChannelIds,
} from './manual-notification-selection'
import { useManualExecution } from './use-manual-execution'
import { useManualNotificationPreview } from './use-manual-notification-preview'

const EMPTY_CHANNELS: readonly NotificationChannelDto[] = []
const CHANNELS_RETRY_SCOPE = 'manual-trigger-channels'

const CONFIRMATION_STALE_TEXT =
  '预览内容或渠道配置已变化，旧预览与确认已失效，本次未发送。若已留下记录，任务日志列表已刷新。请重新预览并确认。'
const CHANNELS_CHANGED_TEXT = '渠道列表已发生变化，当前预览已失效。请重新预览并确认后再发送。'

export interface ManualTriggerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 页面展示用的系统生效时区；只用于标注，不随请求发送浏览器时区。 */
  systemTimeZone: EffectiveTimeZone | null
  /** 查看本次任务详情：由页面关闭本弹窗并打开任务日志详情抽屉。 */
  onViewDetail: (detail: TaskLogDetailDto) => void
  /** 对话框关闭动画结束后的焦点归还回调。 */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * 手动触发通知弹窗：仅提供测试通知与域名到期提醒；默认安全选择测试通知，
 * 展示当前已启用渠道并只按明确选择生成只读预览，确认后才携带对应令牌与完整渠道列表执行。
 */
export function ManualTriggerDialog(props: ManualTriggerDialogProps) {
  const sessionKey = useDialogSessionKey(props.open, 'manual-trigger')
  return <ManualTriggerDialogSession key={sessionKey} {...props} />
}

function ManualTriggerDialogSession({
  open,
  onOpenChange,
  systemTimeZone,
  onViewDetail,
  onCloseAutoFocus,
}: ManualTriggerDialogProps) {
  const queryClient = useQueryClient()
  const [taskType, setTaskType] = useState<ManualNotificationTaskType>(DEFAULT_MANUAL_TASK_TYPE)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [activePreviewChannelId, setActivePreviewChannelId] = useState<number | null>(null)
  const [localExecuting, setLocalExecuting] = useState(false)

  const executingRef = useRef(false)
  const submitLockRef = useRef(false)
  const selectedIdsRef = useRef<number[]>(selectedIds)
  const taskTypeRef = useRef<ManualNotificationTaskType>(taskType)
  const previousChannelsRef = useRef<readonly NotificationChannelDto[] | null>(null)
  const previewButtonRef = useRef<HTMLButtonElement | null>(null)
  const testTypeButtonRef = useRef<HTMLButtonElement | null>(null)
  const hadResultRef = useRef(false)

  selectedIdsRef.current = selectedIds
  taskTypeRef.current = taskType

  const { record, staleNotice, startExecution, lookup, startNewTask, acknowledgeStaleNotice } =
    useManualExecution()
  const executing = record?.phase === 'executing'
  const showResult = record !== null && !(record.phase === 'executing' && localExecuting)
  const busy = executing

  const isLocked = () => busy || executingRef.current
  const updateSelection = (ids: number[], options: { clearActive?: boolean } = {}) => {
    setSelectedIds(ids)
    selectedIdsRef.current = ids
    if (options.clearActive) setActivePreviewChannelId(null)
  }
  const preventLockedDismiss = (event: { preventDefault: () => void }) => {
    if (isLocked()) event.preventDefault()
  }

  const channelsQuery = useQuery({
    queryKey: notificationChannelsQueryKey,
    queryFn: listNotificationChannels,
    enabled: open,
  })
  const channelsRetry = useQueryRetry(channelsQuery, CHANNELS_RETRY_SCOPE)
  const channels = channelsQuery.data?.channels ?? EMPTY_CHANNELS
  const channelsData = channelsQuery.data
  const channelsLoaded = channelsData !== undefined
  const channelsFailed = channelsRetry.showError
  const channelsLoading = channelsQuery.isPending && !channelsLoaded

  const {
    state: previewState,
    setInput,
    previewNow,
    invalidateForChannelChange,
    invalidateForConfirmationStale,
    reset: resetPreview,
  } = useManualNotificationPreview(open, () => {
    void queryClient.invalidateQueries({ queryKey: notificationChannelsQueryKey })
  })

  // 执行中保持锁；离开执行阶段即释放确认锁，允许在错误后重新操作。
  useEffect(() => {
    const isExecuting = record?.phase === 'executing'
    executingRef.current = isExecuting
    if (!isExecuting) {
      submitLockRef.current = false
      setLocalExecuting(false)
    }
  }, [record])

  // 服务端返回 confirmation_stale 等失效结果：废弃预览、刷新渠道列表，并提示重新预览确认。
  useEffect(() => {
    if (!staleNotice) return
    invalidateForConfirmationStale()
    void queryClient.invalidateQueries({ queryKey: notificationChannelsQueryKey })
    acknowledgeStaleNotice()
  }, [staleNotice, invalidateForConfirmationStale, acknowledgeStaleNotice, queryClient])

  // 后台渠道列表变化：仅当已选渠道被删除/停用/修改时废弃预览并移除失效选择，
  // 不自动选入任何新渠道；执行在途时等待结束后再处理，避免影响已提交请求。
  useEffect(() => {
    if (channelsData === undefined) return
    if (isLocked()) return
    const nextChannels = channelsData.channels
    const previous = previousChannelsRef.current
    previousChannelsRef.current = nextChannels
    const currentSelected = selectedIdsRef.current
    if (previous === null) {
      const pruned = pruneSelectedChannelIds(currentSelected, nextChannels)
      if (pruned.changed) {
        updateSelection(pruned.ids)
        setInput(taskTypeRef.current, pruned.ids, { auto: false })
        invalidateForChannelChange()
      }
      return
    }
    const detection = detectBackgroundChannelChange(previous, nextChannels, currentSelected)
    if (!detection.changed) return
    const pruned = pruneSelectedChannelIds(currentSelected, nextChannels)
    if (pruned.changed) {
      updateSelection(pruned.ids, { clearActive: true })
    }
    setInput(taskTypeRef.current, pruned.ids, { auto: false })
    invalidateForChannelChange()
  }, [channelsData, executing, setInput, invalidateForChannelChange])

  const combinedNotice = staleNotice ? 'confirmation_stale' : previewState.notice
  const noticeText =
    combinedNotice === 'confirmation_stale'
      ? CONFIRMATION_STALE_TEXT
      : combinedNotice === 'channels_changed'
        ? CHANNELS_CHANGED_TEXT
        : null

  const sortedSelected = useMemo(() => sortManualChannelIds(selectedIds), [selectedIds])
  const channelById = useMemo(
    () => new Map(channels.map((channel) => [channel.id, channel])),
    [channels],
  )
  const selectedChannelsReady =
    channelsLoaded &&
    !channelsFailed &&
    !channelsQuery.isError &&
    sortedSelected.length > 0 &&
    sortedSelected.every((id) => channelById.get(id)?.enabled === true)

  // 焦点优先级：执行结束回到配置区或旧预览失效时只由这一个 effect 决定焦点。
  // 旧预览失效提示优先保留：有有效选择可重新预览，否则回到可重新选择的任务类型；
  // 不再被「返回配置页就聚焦默认类型」的通用逻辑覆盖。
  useEffect(() => {
    if (showResult) {
      hadResultRef.current = true
      return
    }
    if (noticeText !== null) {
      hadResultRef.current = false
      if (selectedChannelsReady) {
        previewButtonRef.current?.focus()
      } else {
        testTypeButtonRef.current?.focus()
      }
      return
    }
    if (hadResultRef.current) {
      hadResultRef.current = false
      testTypeButtonRef.current?.focus()
    }
  }, [showResult, noticeText, selectedChannelsReady])
  const previewMatches = isPreviewForSelection(previewState.preview, taskType, sortedSelected)
  const previewReady =
    previewState.status === 'ready' &&
    previewMatches &&
    previewState.preview !== null &&
    selectedChannelsReady &&
    !staleNotice
  const canPreview = !busy && selectedChannelsReady && previewState.status !== 'loading'
  const canConfirm = !busy && previewReady && !submitLockRef.current

  const previewButtonLabel =
    previewState.status === 'loading'
      ? '预览中…'
      : previewState.status === 'debouncing'
        ? '立即预览'
        : noticeText !== null || previewState.status === 'error'
          ? '重新预览'
          : '预览'

  const handleSelectionChange = (nextIds: number[]) => {
    if (isLocked()) return
    const sorted = pruneSelectedChannelIds(nextIds, channels).ids
    updateSelection(sorted, { clearActive: true })
    setInput(taskType, sorted, { auto: true })
  }

  const handleTaskTypeChange = (nextType: ManualNotificationTaskType) => {
    if (isLocked() || nextType === taskType) return
    setTaskType(nextType)
    taskTypeRef.current = nextType
    setActivePreviewChannelId(null)
    setInput(nextType, sortedSelected, { auto: true })
  }

  const handlePreviewNow = () => {
    if (isLocked() || !canPreview) return
    previewNow()
  }

  const handleConfirm = () => {
    if (
      isLocked() ||
      submitLockRef.current ||
      !canConfirm ||
      previewState.preview === null ||
      !previewMatches
    ) {
      return
    }
    submitLockRef.current = true
    const started = startExecution({
      taskType: previewState.preview.task_type,
      channelIds: previewState.preview.channel_ids,
      confirmToken: previewState.preview.confirm_token,
    })
    if (!started.accepted) {
      submitLockRef.current = false
      return
    }
    executingRef.current = true
    setLocalExecuting(true)
  }

  const handleOpenChange = (next: boolean) => {
    if (!next && isLocked()) return
    onOpenChange(next)
  }

  const handleNewTask = () => {
    if (isLocked()) return
    if (!startNewTask()) return
    submitLockRef.current = false
    executingRef.current = false
    setLocalExecuting(false)
    setTaskType(DEFAULT_MANUAL_TASK_TYPE)
    taskTypeRef.current = DEFAULT_MANUAL_TASK_TYPE
    updateSelection([], { clearActive: true })
    resetPreview()
  }

  const handleViewDetail = (detail: TaskLogDetailDto) => {
    if (isLocked()) return
    onViewDetail(detail)
  }

  const handleLookup = () => {
    if (isLocked()) return
    lookup()
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        closeDisabled={busy || undefined}
        onEscapeKeyDown={preventLockedDismiss}
        onInteractOutside={preventLockedDismiss}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg md:max-w-xl"
      >
        <div className="shrink-0 border-b border-border/70 px-5 py-4">
          <DialogHeader className="pr-8">
            <DialogTitle>手动触发通知</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              仅支持测试通知与域名到期提醒；每次实际触发都会写入任务日志。
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {showResult && record !== null ? (
            <ManualExecutionResult
              record={record}
              onLookup={handleLookup}
              onViewDetail={handleViewDetail}
              onNewTask={handleNewTask}
            />
          ) : (
            <div className="space-y-5">
              <p
                role="note"
                className="rounded-lg border border-border/70 bg-muted/35 px-3 py-2 text-xs leading-relaxed text-muted-foreground"
              >
                {MANUAL_NOTIFICATION_INDEPENDENCE_NOTE}
              </p>

              <section aria-label="任务类型" className="space-y-2">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-medium text-foreground">任务类型</h3>
                  <p className="text-xs text-muted-foreground">
                    只提供以下两种固定类型，默认选择测试通知；不会发送历史失败通知。
                  </p>
                </div>
                <div
                  role="radiogroup"
                  aria-label="选择手动任务类型"
                  className="grid gap-2 sm:grid-cols-2"
                >
                  {MANUAL_TASK_TYPE_OPTIONS.map((option) => {
                    const selected = option.value === taskType
                    return (
                      <Button
                        key={option.value}
                        ref={
                          option.value === DEFAULT_MANUAL_TASK_TYPE ? testTypeButtonRef : undefined
                        }
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        variant={selected ? 'default' : 'outline'}
                        aria-disabled={busy || undefined}
                        className={cn(
                          'h-auto min-h-12 w-full touch-manipulation flex-col items-start gap-1 p-3 text-left whitespace-normal',
                          busy && 'opacity-50',
                        )}
                        onClick={() => handleTaskTypeChange(option.value)}
                      >
                        <span className="text-sm font-medium">{option.label}</span>
                        <span
                          className={cn(
                            'text-xs leading-snug font-normal wrap-anywhere',
                            selected ? 'text-primary-foreground/85' : 'text-muted-foreground',
                          )}
                        >
                          {option.description}
                        </span>
                      </Button>
                    )
                  })}
                </div>
              </section>

              <ManualChannelPicker
                channels={channels}
                loading={channelsLoading}
                failed={channelsFailed}
                retrying={channelsRetry.retrying}
                onRetry={channelsRetry.retry}
                selectedIds={sortedSelected}
                onChange={handleSelectionChange}
                disabled={busy}
              />

              <section aria-label="消息预览" className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <h3 className="text-sm font-medium text-foreground">消息预览</h3>
                    <p className="text-xs text-muted-foreground">
                      选择变化后会自动防抖生成只读预览，也可立即预览；必须展示当前预览后才能确认发送。
                    </p>
                  </div>
                  <Button
                    ref={previewButtonRef}
                    type="button"
                    variant="outline"
                    size="sm"
                    className={cn(
                      'h-9 shrink-0 touch-manipulation gap-1.5 sm:h-8',
                      (!canPreview || busy) && 'cursor-not-allowed opacity-50',
                    )}
                    aria-disabled={!canPreview || busy || undefined}
                    aria-busy={previewState.status === 'loading' || undefined}
                    onClick={handlePreviewNow}
                  >
                    {previewState.status === 'loading' && (
                      <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />
                    )}
                    {previewButtonLabel}
                  </Button>
                </div>

                {noticeText !== null && (
                  <div
                    role="alert"
                    className="rounded-lg border border-status-warn/40 bg-status-warn-soft/60 px-3 py-2 text-xs leading-relaxed wrap-anywhere text-foreground/90"
                  >
                    {noticeText}
                  </div>
                )}

                {previewState.status === 'error' && (
                  <QueryErrorState
                    variant="compact"
                    title="预览生成失败。"
                    description={previewState.errorMessage ?? '请稍后重试。'}
                    onRetry={handlePreviewNow}
                    retrying={false}
                  />
                )}

                {previewState.status === 'debouncing' && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="flex items-center gap-1.5 text-xs text-muted-foreground"
                  >
                    <LoaderCircle
                      aria-hidden="true"
                      className="size-3.5 motion-safe:animate-spin"
                    />
                    选择已变化，正在准备预览…
                  </p>
                )}

                {previewState.status === 'loading' && (
                  <p
                    role="status"
                    aria-live="polite"
                    aria-busy="true"
                    className="flex items-center gap-1.5 text-xs text-muted-foreground"
                  >
                    <LoaderCircle
                      aria-hidden="true"
                      className="size-3.5 motion-safe:animate-spin"
                    />
                    正在生成预览…
                  </p>
                )}

                {previewState.status === 'idle' && sortedSelected.length === 0 && (
                  <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                    请先选择至少一个已启用的渠道；选择后会自动生成预览，也可点击「预览」。
                  </p>
                )}

                {previewState.status === 'ready' &&
                  previewState.preview !== null &&
                  (previewReady ? (
                    <>
                      <ManualPreviewView
                        preview={previewState.preview}
                        systemTimeZone={systemTimeZone}
                        activeChannelId={activePreviewChannelId}
                        onActiveChannelChange={setActivePreviewChannelId}
                      />
                      {previewState.preview.skip_reason !== null && (
                        <p
                          role="note"
                          className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs leading-relaxed text-muted-foreground"
                        >
                          当前预览不会实际发送；点击「确认发送」只会写入一条
                          {previewState.preview.skip_reason === 'disabled'
                            ? '「已跳过」'
                            : '「无待办」'}
                          任务日志，不调用任何渠道。
                        </p>
                      )}
                    </>
                  ) : (
                    <p
                      role="alert"
                      className="rounded-lg border border-status-warn/40 bg-status-warn-soft/60 px-3 py-2 text-xs leading-relaxed text-foreground/90"
                    >
                      当前选择已变化，旧预览已失效；请重新预览并确认后再发送。
                    </p>
                  ))}
              </section>
            </div>
          )}
        </div>

        {!showResult && (
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-border/70 bg-muted/40 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[11px] leading-relaxed text-muted-foreground sm:max-w-[55%]">
              {busy
                ? '执行请求已提交，正在等待服务端结果；完成前无法关闭弹窗或重复发送。'
                : '确认发送会按当前预览对应的任务类型、完整渠道列表与确认令牌发起一次执行请求。'}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button
                type="button"
                variant="outline"
                className={cn(
                  'h-10 w-full touch-manipulation sm:h-8 sm:w-auto',
                  busy && 'cursor-not-allowed opacity-50',
                )}
                aria-disabled={busy || undefined}
                onClick={() => handleOpenChange(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                className={cn(
                  'h-10 w-full touch-manipulation gap-1.5 sm:h-8 sm:w-auto',
                  (!canConfirm || busy) && 'cursor-not-allowed opacity-50',
                )}
                aria-disabled={!canConfirm || busy || undefined}
                aria-busy={busy || undefined}
                onClick={handleConfirm}
              >
                {busy && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
                {busy ? '发送中…' : '确认发送'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
