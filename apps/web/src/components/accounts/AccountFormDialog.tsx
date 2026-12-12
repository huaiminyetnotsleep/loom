import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  accountTagsQueryKey,
  accountsQueryKey,
  createAccount,
  listAccountTags,
  updateAccount,
} from '@/api'
import type { AccountRow } from '@/api'
import { ACCOUNT_NOTES_MAX_LENGTH } from '@loom/contracts/accounts'
import { cn } from '@/lib/utils'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { confirmPendingTag } from '@/components/shared/tag-input'
import { AccountTagInput } from './AccountTagInput'
import { describeAccountError } from './account-errors'
import { notifyAccountCreated, notifyAccountUpdated } from './account-toast'
import { addTag, initialFormValues, toAccountInput, validateAccountForm } from './account-form'
import type { AccountFormField, AccountFormErrors, AccountFormValues } from './account-form'

/** 字段顺序；提交校验失败时按此顺序聚焦第一个出错的输入框。 */
const FIELD_ORDER: AccountFormField[] = ['name', 'identifier', 'email', 'passwordLocation', 'notes']

export interface AccountFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 传入时为编辑该账号，缺省为新建。 */
  account?: AccountRow | null
  /** 新建时可传模板账号（“以此新建”）：沿用其登录账号、邮箱、标签与密码库位置；编辑时忽略。 */
  template?: AccountRow | null
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

export function AccountFormDialog({
  open,
  onOpenChange,
  account,
  template,
  onCloseAutoFocus,
}: AccountFormDialogProps) {
  const queryClient = useQueryClient()
  const editing = account != null

  const [values, setValues] = useState<AccountFormValues>(initialFormValues)
  const [errors, setErrors] = useState<AccountFormErrors>({})
  const [message, setMessage] = useState<string | null>(null)
  const [tagMessage, setTagMessage] = useState<string | null>(null)

  const nameRef = useRef<HTMLInputElement>(null)
  const identifierRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const tagInputRef = useRef<HTMLInputElement>(null)
  const passwordLocationRef = useRef<HTMLInputElement>(null)
  const notesRef = useRef<HTMLTextAreaElement>(null)
  const fieldRefs: Record<AccountFormField, { current: { focus(): void } | null }> = {
    name: nameRef,
    identifier: identifierRef,
    email: emailRef,
    passwordLocation: passwordLocationRef,
    notes: notesRef,
  }

  // 标签候选只在弹窗打开时请求；候选仅来自账号，与域名的标签互不混用。
  const tagsQuery = useQuery({
    queryKey: accountTagsQueryKey,
    queryFn: listAccountTags,
    enabled: open,
  })

  // 提交进行中的重复触发用 ref 同步拦截：state 更新前的第二次触发拦不住。
  const submittingRef = useRef(false)

  // 每次打开时按目标账号重置：编辑完整回填，新建可带模板（“以此新建”）或清空并默认启用；同时清掉上次的校验与请求错误。
  useEffect(() => {
    if (!open) return
    setValues(initialFormValues(account, template))
    setErrors({})
    setMessage(null)
    setTagMessage(null)
    // 初始值在本 effect 里才写入，晚于 Radix 打开时的自动聚焦；等一帧让值先进入 DOM 再聚焦名称输入框。
    const frame = requestAnimationFrame(() => {
      nameRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, account, template])

  const mutation = useMutation({
    mutationFn: async (current: AccountFormValues) => {
      const input = toAccountInput(current)
      const row = account ? await updateAccount(account.id, input) : await createAccount(input)
      // 列表与账号标签候选刷新完成后再关闭对话框，避免焦点还给一行即将变更的旧行。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: accountsQueryKey }),
        queryClient.invalidateQueries({ queryKey: accountTagsQueryKey }),
      ])
      return row
    },
    onSuccess: (row) => {
      if (editing) {
        notifyAccountUpdated(row)
      } else {
        notifyAccountCreated(row)
      }
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      setMessage(describeAccountError(error, '保存失败'))
    },
    onSettled: () => {
      submittingRef.current = false
    },
  })

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (submittingRef.current) return

    // 先并入输入框里未确认的标签；出错时聚焦标签输入框并保留输入。
    const pending = confirmPendingTag(values, addTag)
    if (pending.error) {
      setValues(pending.values)
      setTagMessage(pending.error)
      tagInputRef.current?.focus()
      return
    }
    const next = pending.values

    const nextErrors = validateAccountForm(next)
    const firstField = FIELD_ORDER.find((field) => nextErrors[field])
    if (firstField) {
      setValues(next)
      setErrors(nextErrors)
      fieldRefs[firstField].current?.focus()
      return
    }

    setMessage(null)
    setValues(next)
    submittingRef.current = true
    mutation.mutate(next)
  }

  const clearError = (field: AccountFormField) => {
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev))
  }

  // 保存中不允许 Esc 或点遮罩关闭：迟到的响应会落到下一次打开的表单上。
  const blockDismiss = {
    onEscapeKeyDown: (event: KeyboardEvent) => {
      if (submittingRef.current) event.preventDefault()
    },
    onInteractOutside: (event: Event) => {
      if (submittingRef.current) event.preventDefault()
    },
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        {...blockDismiss}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg md:max-w-xl"
      >
        <div className="shrink-0 border-b border-border/70 px-5 py-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{editing ? '编辑账号' : '新建账号'}</DialogTitle>
            <DialogDescription className="sr-only">
              填写账号名称、登录账号、绑定邮箱、标签、密码库位置与备注
            </DialogDescription>
          </DialogHeader>
        </div>
        {/* 浏览器会把「登录账号 + 邮箱」识别成登录表单：整体关闭自动填充与原生校验气泡，错误一律就近显示。 */}
        <form
          onSubmit={submit}
          autoComplete="off"
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="space-y-1.5">
              <Label htmlFor="account-form-name">账号名称</Label>
              <Input
                id="account-form-name"
                ref={nameRef}
                value={values.name}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, name: event.target.value }))
                  clearError('name')
                }}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'account-form-name-error' : undefined}
                placeholder="可选，例如 GitHub 工作号"
                className="h-10 sm:h-8"
              />
              {errors.name && (
                <p id="account-form-name-error" className="text-sm text-destructive">
                  {errors.name}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="account-form-identifier">登录账号</Label>
              <Input
                id="account-form-identifier"
                ref={identifierRef}
                value={values.identifier}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, identifier: event.target.value }))
                  clearError('identifier')
                }}
                aria-invalid={errors.identifier ? true : undefined}
                aria-describedby={errors.identifier ? 'account-form-identifier-error' : undefined}
                placeholder="网站上的用户名、邮箱或手机号"
                className="h-10 sm:h-8"
              />
              {errors.identifier && (
                <p id="account-form-identifier-error" className="text-sm text-destructive">
                  {errors.identifier}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="account-form-email">绑定邮箱</Label>
              <Input
                id="account-form-email"
                ref={emailRef}
                type="email"
                value={values.email}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, email: event.target.value }))
                  clearError('email')
                }}
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? 'account-form-email-error' : undefined}
                placeholder="可选，可与登录账号不同"
                className="h-10 sm:h-8"
              />
              {errors.email && (
                <p id="account-form-email-error" className="text-sm text-destructive">
                  {errors.email}
                </p>
              )}
            </div>
            <AccountTagInput
              tags={values.tags}
              tagInput={values.tagInput}
              error={tagMessage}
              inputRef={tagInputRef}
              suggestions={tagsQuery.data?.tags}
              queryError={tagsQuery.isError}
              onRetry={() => void tagsQuery.refetch()}
              onChange={(tags, tagInput) => setValues((prev) => ({ ...prev, tags, tagInput }))}
              onTagsChange={(tags) => setValues((prev) => ({ ...prev, tags }))}
              onTagInputChange={(tagInput) => setValues((prev) => ({ ...prev, tagInput }))}
              onErrorChange={setTagMessage}
            />
            <div className="space-y-1.5">
              <Label htmlFor="account-form-password-location">密码库位置</Label>
              <Input
                id="account-form-password-location"
                ref={passwordLocationRef}
                value={values.passwordLocation}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, passwordLocation: event.target.value }))
                  clearError('passwordLocation')
                }}
                aria-invalid={errors.passwordLocation ? true : undefined}
                aria-describedby={
                  errors.passwordLocation
                    ? 'account-form-password-location-error'
                    : 'account-form-password-location-help'
                }
                placeholder="可选，例如 Bitwarden → 工作 / 网站登录"
                className="h-10 sm:h-8"
              />
              <p id="account-form-password-location-help" className="text-xs text-muted-foreground">
                只记录密码在密码库中的存放位置，请勿填写真实密码。
              </p>
              {errors.passwordLocation && (
                <p id="account-form-password-location-error" className="text-sm text-destructive">
                  {errors.passwordLocation}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="account-form-notes">备注</Label>
              <Textarea
                id="account-form-notes"
                ref={notesRef}
                value={values.notes}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, notes: event.target.value }))
                  clearError('notes')
                }}
                maxLength={ACCOUNT_NOTES_MAX_LENGTH}
                aria-invalid={errors.notes ? true : undefined}
                aria-describedby={errors.notes ? 'account-form-notes-error' : undefined}
                className="min-h-20 sm:min-h-16"
                placeholder="可选，比如用途、注册方式或其他提醒"
              />
              {errors.notes && (
                <p id="account-form-notes-error" className="text-sm text-destructive">
                  {errors.notes}
                </p>
              )}
            </div>
            <div className="flex items-center justify-between gap-3 rounded-md border border-input px-3 py-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="account-form-active">启用</Label>
                <p className="text-xs text-muted-foreground">停用后账号仍会留在列表中</p>
              </div>
              <Switch
                id="account-form-active"
                checked={values.isActive}
                onCheckedChange={(checked) => setValues((prev) => ({ ...prev, isActive: checked }))}
                aria-label="启用该账号"
              />
            </div>
            {message && (
              <p role="alert" className="text-sm text-destructive">
                {message}
              </p>
            )}
          </div>
          {/* 保存中不用 disabled（会把焦点甩到 body），改用 aria-disabled 外观并在各入口拦截触发。 */}
          <div className="grid shrink-0 grid-cols-2 gap-2.5 border-t border-border/70 bg-muted/40 px-5 py-3 sm:flex sm:flex-row sm:justify-end sm:gap-2">
            <Button
              type="button"
              variant="outline"
              aria-disabled={mutation.isPending || undefined}
              className={cn(
                'h-10 w-full touch-manipulation sm:h-8 sm:w-auto',
                mutation.isPending && 'opacity-50',
              )}
              onClick={() => {
                if (!submittingRef.current) onOpenChange(false)
              }}
            >
              取消
            </Button>
            <Button
              type="submit"
              aria-disabled={mutation.isPending || undefined}
              className={cn(
                'h-10 w-full touch-manipulation sm:h-8 sm:w-auto',
                mutation.isPending && 'opacity-50',
              )}
            >
              {mutation.isPending ? '保存中…' : editing ? '保存' : '新建'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
