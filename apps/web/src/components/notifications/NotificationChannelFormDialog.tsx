import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleAlert } from 'lucide-react'
import {
  NOTIFICATION_CHANNEL_NAME_MAX_LENGTH,
  NOTIFICATION_CHANNEL_TYPES,
  type NotificationChannelCreateInput,
  type NotificationChannelDto,
  type NotificationChannelPatch,
  type NotificationChannelTestRequest,
  type NotificationChannelType,
} from '@loom/contracts/notifications'
import {
  createNotificationChannel,
  notificationChannelsQueryKey,
  testNotificationChannel,
  testNotificationChannelDraft,
  updateNotificationChannel,
} from '@/api'
import { cn } from '@/lib/utils'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { FormErrorMessage } from '@/components/shared/FormErrorMessage'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { NotificationChannelBadge } from './NotificationChannelBadge'
import {
  CHANNEL_CONFIG_FIELDS,
  CHANNEL_TYPE_GUIDES,
  buildChannelCreateInput,
  buildChannelEditPatch,
  buildChannelTestRequest,
  emptyChannelFormValues,
  firstChannelConfigErrorField,
  firstChannelFormErrorField,
  initialChannelFormValues,
  splitChannelFormError,
  validateChannelConfig,
  validateChannelForm,
  visibleChannelFormFields,
  withChannelTypeChanged,
  type NotificationChannelConfigField,
  type NotificationChannelFormErrors,
  type NotificationChannelFormField,
  type NotificationChannelFormValues,
} from './notification-channel-form'
import { useDialogSessionKey } from './notification-dialog-session'
import {
  describeNotificationCode,
  isChannelLimitReachedError,
  isChannelNotFoundError,
} from './notification-errors'
import { NOTIFICATION_CHANNEL_TYPE_LABELS } from './notification-labels'
import { notifyChannelCreated, notifyChannelUpdated } from './notification-toast'

type ChannelSaveVariables =
  | { kind: 'create'; input: NotificationChannelCreateInput }
  | { kind: 'update'; id: number; patch: NotificationChannelPatch }

type ChannelTestVariables =
  { kind: 'draft'; input: NotificationChannelTestRequest } | { kind: 'saved'; id: number }

interface ChannelTestResult {
  ok: boolean
  message: string
}

export interface NotificationChannelFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 传入时为编辑该渠道，缺省为新建。 */
  channel?: NotificationChannelDto | null
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

interface ChannelConfigFieldsProps {
  type: NotificationChannelType
  values: NotificationChannelFormValues
  errors: NotificationChannelFormErrors
  busy: boolean
  revealed: Partial<Record<NotificationChannelConfigField, boolean>>
  onValueChange: (field: NotificationChannelConfigField, value: string) => void
  onRevealChange: (field: NotificationChannelConfigField, revealed: boolean) => void
}

/** 按渠道类型渲染配置字段与获取步骤；敏感字段用 PasswordInput，默认掩码。 */
function ChannelConfigFields({
  type,
  values,
  errors,
  busy,
  revealed,
  onValueChange,
  onRevealChange,
}: ChannelConfigFieldsProps) {
  const guide = CHANNEL_TYPE_GUIDES[type]
  return (
    <>
      {guide.length > 0 && (
        <div
          role="note"
          className="space-y-1.5 rounded-lg border border-border/60 bg-muted/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground"
        >
          <p className="font-medium text-foreground/85">怎么获取</p>
          <ol className="list-decimal space-y-1 pl-4">
            {guide.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </div>
      )}
      {CHANNEL_CONFIG_FIELDS[type].map((field) => {
        const id = `channel-form-${field.key}`
        const error = errors[field.key]
        const describedBy = error ? `${id}-error` : undefined
        return (
          <div key={field.key} className="space-y-1.5">
            <Label htmlFor={id}>{field.label}</Label>
            {field.sensitive ? (
              <PasswordInput
                id={id}
                label={field.label}
                value={values[field.key]}
                readOnly={busy}
                toggleDisabled={busy}
                revealed={revealed[field.key] ?? false}
                onRevealedChange={(next) => onRevealChange(field.key, next)}
                maxLength={field.maxLength}
                autoComplete="off"
                placeholder={field.placeholder}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy}
                className="h-10 sm:h-8"
                onChange={(event) => onValueChange(field.key, event.target.value)}
              />
            ) : (
              <Input
                id={id}
                value={values[field.key]}
                readOnly={busy}
                maxLength={field.maxLength}
                inputMode={field.inputMode}
                autoComplete="off"
                spellCheck={false}
                placeholder={field.placeholder}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy}
                className="h-10 sm:h-8"
                onChange={(event) => onValueChange(field.key, event.target.value)}
              />
            )}
            {error && (
              <p id={`${id}-error`} className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        )
      })}
    </>
  )
}

/**
 * 新建/编辑通知渠道弹窗。
 *
 * 新建时先选渠道类型，再填该类型的配置；编辑时类型固定、凭据不回显（只显示凭据摘要），
 * 默认只改名称，点「更换配置」展开完整配置字段，保存时整体替换配置。
 * 底部的「发送测试」：新建或展开更换配置时用草稿配置调用草稿测试接口，
 * 编辑且未更换配置时用已保存的配置调用渠道测试接口；结果行内显示中文原因。
 */
export function NotificationChannelFormDialog(props: NotificationChannelFormDialogProps) {
  const { open, channel } = props
  // 会话 key 只在打开（或打开期间换目标）时递增，关闭时不变：退出动画期间保持同一棵树，
  // Radix Presence 才能播放淡出；重新打开时换新 key 全新挂载，首帧不带上一次的凭据。
  const sessionKey = useDialogSessionKey(open, channel ? `edit-${channel.id}` : 'new')
  return <ChannelFormSession key={sessionKey} {...props} />
}

function ChannelFormSession({
  open,
  onOpenChange,
  channel,
  onCloseAutoFocus,
}: NotificationChannelFormDialogProps) {
  const queryClient = useQueryClient()
  const editing = channel != null
  const [type, setType] = useState<NotificationChannelType | null>(channel?.type ?? null)
  const [values, setValues] = useState<NotificationChannelFormValues>(() =>
    initialChannelFormValues(channel),
  )
  const [errors, setErrors] = useState<NotificationChannelFormErrors>({})
  const [typeError, setTypeError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<ChannelTestResult | null>(null)
  const [replaceConfig, setReplaceConfig] = useState(false)
  const [revealed, setRevealed] = useState<
    Partial<Record<NotificationChannelConfigField, boolean>>
  >({})

  const formRef = useRef<HTMLFormElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const typeTriggerRef = useRef<HTMLButtonElement>(null)
  // 提交/测试进行中的重复触发用 ref 同步拦截：state 更新前的第二次触发拦不住。
  const submittingRef = useRef(false)
  const testingRef = useRef(false)

  const activeType = channel?.type ?? type
  const configVisible = activeType !== null && (!channel || replaceConfig)

  const invalidateChannels = () =>
    queryClient.invalidateQueries({ queryKey: notificationChannelsQueryKey })

  /** 把服务端错误归位到当前可见字段，返回整体提示（全部归位且可见时为 null）。 */
  const applyFormError = (error: unknown, fallbackPrefix: string): string | null => {
    const { fields, message: fallback } = splitChannelFormError(
      error,
      fallbackPrefix,
      visibleChannelFormFields(activeType, configVisible),
    )
    if (Object.keys(fields).length > 0) {
      setErrors((previous) => ({ ...previous, ...fields }))
    }
    return fallback
  }

  const saveMutation = useMutation({
    mutationFn: async (variables: ChannelSaveVariables) => {
      const saved =
        variables.kind === 'create'
          ? await createNotificationChannel(variables.input)
          : await updateNotificationChannel(variables.id, variables.patch)
      await invalidateChannels()
      return saved
    },
    onSuccess: (saved, variables) => {
      if (variables.kind === 'create') notifyChannelCreated(saved.name)
      else notifyChannelUpdated(saved.name)
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      // 渠道已被删除或已达上限时刷新列表，弹窗保留并显示原因。
      if (isChannelNotFoundError(error) || isChannelLimitReachedError(error)) {
        void invalidateChannels()
      }
      setMessage(applyFormError(error, '保存失败'))
    },
    onSettled: () => {
      submittingRef.current = false
    },
  })

  const testMutation = useMutation({
    mutationFn: (variables: ChannelTestVariables) =>
      variables.kind === 'draft'
        ? testNotificationChannelDraft(variables.input)
        : testNotificationChannel(variables.id),
    onSuccess: (result) => {
      setTestResult(
        result.ok
          ? { ok: true, message: '测试消息已发送，请到接收端查看。' }
          : { ok: false, message: `测试发送失败：${describeNotificationCode(result.error)}` },
      )
    },
    onError: (error: unknown) => {
      if (isChannelNotFoundError(error)) void invalidateChannels()
      const fallback = applyFormError(error, '请求失败')
      setTestResult(fallback === null ? null : { ok: false, message: `测试发送失败：${fallback}` })
    },
    onSettled: () => {
      testingRef.current = false
    },
  })

  // 打开时聚焦入口：新建聚焦类型选择，编辑聚焦名称输入框。表单状态由外层 key 在每次打开时重置。
  const editingChannelId = channel?.id ?? null
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      if (editingChannelId !== null) nameRef.current?.focus()
      else typeTriggerRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, editingChannelId])

  // 关闭后退出动画期间旧会话仍挂载（key 不变）：清空输入值与明文、错误和提示，避免凭据留在内存。
  useEffect(() => {
    if (open) return
    setValues(emptyChannelFormValues())
    setRevealed({})
    setErrors({})
    setTestResult(null)
    setMessage(null)
    setReplaceConfig(false)
  }, [open])

  const busy = saveMutation.isPending || testMutation.isPending
  const busyNow = () => submittingRef.current || testingRef.current
  /** 渲染状态或同步 ref 任一表示进行中；事件处理用它拦截重复操作。 */
  const isBusy = () => busy || busyNow()

  const focusField = (field: NotificationChannelFormField) => {
    if (field === 'name') {
      nameRef.current?.focus()
      return
    }
    const input = formRef.current?.querySelector<HTMLElement>(`#channel-form-${field}`)
    input?.focus()
  }

  const updateField = (field: keyof NotificationChannelFormValues, value: string) => {
    if (isBusy()) return
    setValues((previous) => ({ ...previous, [field]: value }))
    setErrors((previous) => {
      if (!previous[field]) return previous
      const next = { ...previous }
      delete next[field]
      return next
    })
    setMessage(null)
    setTestResult(null)
  }

  const handleTypeChange = (value: string) => {
    if (isBusy()) return
    const nextType = NOTIFICATION_CHANNEL_TYPES.find((candidate) => candidate === value)
    if (!nextType) return
    setType(nextType)
    setValues((previous) => withChannelTypeChanged(previous))
    setErrors({})
    setTypeError(null)
    setMessage(null)
    setTestResult(null)
    setRevealed({})
  }

  const toggleReplaceConfig = () => {
    if (!channel || isBusy()) return
    const next = !replaceConfig
    setReplaceConfig(next)
    setMessage(null)
    if (!next) {
      // 收起更换配置时清空新填的配置与已展开的明文状态，只保留名称。
      setValues((previous) => withChannelTypeChanged(previous))
      setErrors({})
      setRevealed({})
    }
    setTestResult(null)
  }

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!open || isBusy()) return
    setMessage(null)
    if (!activeType) {
      setTypeError('请选择渠道类型')
      typeTriggerRef.current?.focus()
      return
    }
    const checkConfig = !editing || replaceConfig
    const nextErrors = validateChannelForm(activeType, values, { requireConfig: checkConfig })
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      const firstField = firstChannelFormErrorField(activeType, nextErrors)
      if (firstField) focusField(firstField)
      return
    }
    setErrors({})
    setTestResult(null)
    if (channel) {
      const patch = buildChannelEditPatch(channel, values, replaceConfig)
      if (!patch) {
        onOpenChange(false)
        return
      }
      submittingRef.current = true
      saveMutation.mutate({ kind: 'update', id: channel.id, patch })
      return
    }
    submittingRef.current = true
    saveMutation.mutate({ kind: 'create', input: buildChannelCreateInput(activeType, values) })
  }

  const test = () => {
    if (!open || isBusy()) return
    if (!activeType) {
      setTypeError('请选择渠道类型')
      typeTriggerRef.current?.focus()
      return
    }
    setMessage(null)
    setTestResult(null)
    if (channel && !replaceConfig) {
      // 凭据不回显：未更换配置时用已保存的配置测试。
      testingRef.current = true
      testMutation.mutate({ kind: 'saved', id: channel.id })
      return
    }
    const configErrors = validateChannelConfig(activeType, values)
    if (Object.keys(configErrors).length > 0) {
      setErrors((previous) => ({ ...previous, ...configErrors }))
      const firstField = firstChannelConfigErrorField(activeType, configErrors)
      if (firstField) focusField(firstField)
      setTestResult({ ok: false, message: '请先修正表单里标红的配置项，再发送测试。' })
      return
    }
    testingRef.current = true
    testMutation.mutate({ kind: 'draft', input: buildChannelTestRequest(activeType, values) })
  }

  // 保存/测试进行中拦截关闭：迟到的响应不能落到下一次打开的表单上。
  const handleOpenChange = (next: boolean) => {
    if (!next && isBusy()) return
    onOpenChange(next)
  }

  const footerButtonClass = cn(
    'h-10 w-full touch-manipulation sm:h-8 sm:w-auto',
    busy && 'opacity-50',
  )

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        closeDisabled={busy || undefined}
        onEscapeKeyDown={(event) => {
          if (isBusy()) event.preventDefault()
        }}
        onInteractOutside={(event) => {
          if (isBusy()) event.preventDefault()
        }}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg md:max-w-xl"
      >
        <div className="shrink-0 border-b border-border/70 px-5 py-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{editing ? '编辑渠道' : '新建渠道'}</DialogTitle>
            <DialogDescription className="sr-only">
              {editing ? '修改渠道名称或更换凭据配置' : '选择渠道类型并填写需要的配置'}
            </DialogDescription>
          </DialogHeader>
        </div>
        <form ref={formRef} onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {editing ? (
              <div className="space-y-1.5">
                <p className="text-sm leading-none font-medium">渠道类型</p>
                <div className="flex items-center gap-2">
                  <NotificationChannelBadge type={channel.type} />
                  <span className="text-sm text-muted-foreground">类型创建后不可更改</span>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="channel-form-type">渠道类型</Label>
                <Select value={activeType ?? undefined} onValueChange={handleTypeChange}>
                  <SelectTrigger
                    id="channel-form-type"
                    ref={typeTriggerRef}
                    aria-disabled={busy || undefined}
                    aria-invalid={typeError ? true : undefined}
                    aria-describedby={
                      typeError ? 'channel-form-type-error' : 'channel-form-type-note'
                    }
                    className={cn('h-10 w-full sm:h-8', busy && 'opacity-50')}
                  >
                    <SelectValue placeholder="选择渠道类型" />
                  </SelectTrigger>
                  <SelectContent>
                    {NOTIFICATION_CHANNEL_TYPES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {NOTIFICATION_CHANNEL_TYPE_LABELS[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {typeError ? (
                  <p id="channel-form-type-error" className="text-sm text-destructive">
                    {typeError}
                  </p>
                ) : (
                  <p id="channel-form-type-note" className="text-xs text-muted-foreground">
                    先选择渠道类型，再填写对应配置。
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="channel-form-name">名称</Label>
              <Input
                id="channel-form-name"
                ref={nameRef}
                value={values.name}
                readOnly={busy}
                maxLength={NOTIFICATION_CHANNEL_NAME_MAX_LENGTH}
                autoComplete="off"
                placeholder="例如 运维群通知"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'channel-form-name-error' : undefined}
                className="h-10 sm:h-8"
                onChange={(event) => updateField('name', event.target.value)}
              />
              {errors.name && (
                <p id="channel-form-name-error" className="text-sm text-destructive">
                  {errors.name}
                </p>
              )}
            </div>

            {channel && (
              <div className="space-y-2">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  当前凭据：<span className="font-mono break-all">{channel.hint}</span>
                  {replaceConfig
                    ? '。保存后会整体替换为下面的新配置。'
                    : '。凭据不会回显，需要更换时点「更换配置」。'}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-expanded={replaceConfig}
                  aria-disabled={busy || undefined}
                  className={cn('touch-manipulation', busy && 'opacity-50')}
                  onClick={toggleReplaceConfig}
                >
                  {replaceConfig ? '取消更换配置' : '更换配置'}
                </Button>
              </div>
            )}

            {configVisible && activeType && (
              <ChannelConfigFields
                type={activeType}
                values={values}
                errors={errors}
                busy={busy}
                revealed={revealed}
                onValueChange={updateField}
                onRevealChange={(field, next) => {
                  if (isBusy()) return
                  setRevealed((previous) => ({ ...previous, [field]: next }))
                }}
              />
            )}

            {testResult && (
              <p
                role={testResult.ok ? 'status' : 'alert'}
                className={cn(
                  'flex items-start gap-1.5 text-sm break-words',
                  testResult.ok ? 'text-status-ok' : 'text-destructive',
                )}
              >
                {testResult.ok ? (
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                ) : (
                  <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                )}
                <span>{testResult.message}</span>
              </p>
            )}
          </div>
          <FormErrorMessage message={message} />
          {/* 进行中不用 disabled（会把焦点甩到 body），改用 aria-disabled 外观并在各入口拦截触发。 */}
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-border/70 bg-muted/40 px-5 py-3 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              aria-disabled={busy || undefined}
              className={footerButtonClass}
              onClick={() => handleOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-disabled={busy || undefined}
              className={footerButtonClass}
              onClick={test}
            >
              {testMutation.isPending ? '测试中…' : '发送测试'}
            </Button>
            <Button type="submit" aria-disabled={busy || undefined} className={footerButtonClass}>
              {saveMutation.isPending ? '保存中…' : '保存'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
