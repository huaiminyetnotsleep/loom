import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  accountEmailsQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  accountsQueryKey,
  createAccount,
  domainsQueryKey,
  listAccountTags,
  updateAccount,
} from '@/api'
import type { AccountRow, SiteRow } from '@/api'
import { ACCOUNT_NOTES_MAX_LENGTH, ACCOUNT_SITES_MAX } from '@loom/contracts/accounts'
import { ApiError } from '@/api/client'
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
import { useQueryRetry } from '@/components/shared/use-query-retry'
import { DomainImpactDialog } from '@/components/domains/DomainImpactDialog'
import {
  DOMAIN_IMPACT_CHECK_FAILED_MESSAGE,
  checkAccountDomainImpact,
} from '@/components/domains/domain-account-impact'
import { useImpactSaveFlow } from '@/components/domains/impact-save-flow'
import { getUnfilteredCardSitesUpdateCount } from '@/components/sites/use-site-all'
import { AccountTagInput } from './AccountTagInput'
import { AccountSitePicker } from './AccountSitePicker'
import type { AccountCreatedSite, AccountFixedSite } from './AccountSitePicker'
import { describeAccountError } from './account-errors'
import { invalidateSiteCounts } from './invalidate-site-counts'
import { notifyAccountCreated, notifyAccountUpdated } from './account-toast'
import {
  cancelStaleUnfilteredAccountsRequest,
  refreshAccountsAfterQuickCreate,
} from './account-quick-create-refresh'
import {
  addCreatedSite,
  addTag,
  initialFormValues,
  planAccountEditSubmit,
  toAccountInput,
  validateAccountForm,
} from './account-form'
import type {
  AccountFormField,
  AccountFormErrors,
  AccountFormSubmit,
  AccountFormValues,
  AccountSaveRequest,
} from './account-form'

/** 字段顺序；提交校验失败时按此顺序聚焦第一个出错的输入框。 */
const FIELD_ORDER: AccountFormField[] = ['name', 'identifier', 'email', 'passwordLocation', 'notes']

/**
 * 本次提交会不会改动站点列表实时统计的账号数：新建带了站点（提交体缺省按未关联
 * 处理），或编辑 PATCH 显式携带 site_ids——增量 diff 只在站点列表真正变化时才
 * 带上它，清空的空数组也算变化。
 */
function changesSiteCounts(variables: AccountFormSubmit): boolean {
  if (variables.mode === 'create') return (variables.input.site_ids?.length ?? 0) > 0
  return variables.input.site_ids !== undefined
}

export interface AccountFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 传入时为编辑该账号，缺省为新建。 */
  account?: AccountRow | null
  /** 新建时可传模板账号（“以此新建”）：沿用其登录账号、邮箱、标签与密码库位置；编辑时忽略。 */
  template?: AccountRow | null
  /** 新建时预选的站点编号（例如在站点表单里新建账号）；编辑账号时忽略。 */
  createSiteId?: number | null
  /** 新建时固定关联的站点：自动选中、不可移除、可再添加其他站点；编辑账号时忽略。 */
  fixedSite?: AccountFixedSite | null
  /** 标明当前弹窗由外层表单作为子弹窗打开；一层约束下子弹窗内不再提供新建入口。 */
  nested?: boolean
  /**
   * 快捷新建模式（仅新建生效）：写成功后先取消未筛选账号整表可能在途的旧请求并等取消
   * 结算，再经 onCreated 交还创建结果，让调用方记录同步基线并回填草稿，随后才启动
   * 创建后的账号缓存刷新；其余表单字段与保存行为不变。
   */
  quickCreate?: boolean
  /** 新建成功后的回调（编辑成功不触发）；站点表单借此把新账号加入已选名单。 */
  onCreated?: (account: AccountRow) => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

/** 快捷新建站点弹窗的渲染参数：由顶层入口注入，账号模块本身不直接依赖站点表单。 */
export interface QuickCreateSiteDialogControls {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (site: SiteRow) => void
  onCloseAutoFocus: (event: Event) => void
}

export interface AccountFormDialogCoreProps extends AccountFormDialogProps {
  /** 提供时渲染快捷新建站点弹窗并显示「新建站点」入口；nested 为真时一律不显示。 */
  renderNewSiteDialog?: (controls: QuickCreateSiteDialogControls) => ReactNode
}

/** 账号表单弹窗本体；嵌套在站点表单里时直接使用本组件（nested），不经过顶层包装。 */
export function AccountFormDialogCore({
  open,
  onOpenChange,
  account,
  template,
  createSiteId,
  fixedSite,
  nested = false,
  quickCreate = false,
  onCreated,
  onCloseAutoFocus,
  renderNewSiteDialog,
}: AccountFormDialogCoreProps) {
  const queryClient = useQueryClient()
  const editing = account != null
  const fixedSiteId = editing ? null : (fixedSite?.id ?? null)
  const quickCreateMode = quickCreate && !editing

  const [values, setValues] = useState<AccountFormValues>(initialFormValues)
  const [errors, setErrors] = useState<AccountFormErrors>({})
  const [message, setMessage] = useState<string | null>(null)
  const [tagMessage, setTagMessage] = useState<string | null>(null)
  const [siteDialogOpen, setSiteDialogOpen] = useState(false)
  // 快捷新建成功的站点（创建响应里的真实行与当时的整表成功更新次数基线）：
  // 整表尚未有创建后的权威快照时用来补齐候选与显示小块。
  const [createdSites, setCreatedSites] = useState<AccountCreatedSite[]>([])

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
  const tagsRetry = useQueryRetry(tagsQuery)

  // 提交进行中的重复触发用 ref 同步拦截：state 更新前的第二次触发拦不住。
  const submittingRef = useRef(false)
  // 打开轮次：每次打开递增；roundClosedRef 记录已结束的轮次号（成功/取消/零改动关闭时写入），
  // 提交失败不标记，允许原地重试。上一轮的迟到响应凭轮次号被丢弃。
  const roundRef = useRef(0)
  const roundClosedRef = useRef(0)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const newSiteButtonRef = useRef<HTMLButtonElement>(null)
  // 快捷新建站点弹窗所属的打开轮次：null 表示未打开；上一轮会话的迟到回调凭轮次号丢弃。
  const siteDialogRoundRef = useRef<number | null>(null)

  const impactFlow = useImpactSaveFlow<AccountSaveRequest>({
    check: ({ check }) => checkAccountDomainImpact(check.account, check.nextSiteIds),
    save: ({ submit }) => {
      submittingRef.current = true
      mutation.mutate(submit)
    },
    onCheckFailed: () => setMessage(DOMAIN_IMPACT_CHECK_FAILED_MESSAGE),
  })

  const captureReturnFocus = () => {
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      returnFocusRef.current = document.activeElement
    }
  }

  const handleImpactCloseAutoFocus = (event: Event) => {
    event.preventDefault()
    const target = returnFocusRef.current
    returnFocusRef.current = null
    if (target?.isConnected) target.focus()
  }

  // 每次打开时按目标账号重置：编辑完整回填，新建可带模板（“以此新建”）或预选站点、或清空并默认启用；同时清掉上次的校验与请求错误。
  useEffect(() => {
    if (!open) return
    roundRef.current += 1
    roundClosedRef.current = 0
    siteDialogRoundRef.current = null
    setSiteDialogOpen(false)
    setCreatedSites([])
    setValues(initialFormValues(account, template, createSiteId, fixedSiteId))
    setErrors({})
    setMessage(null)
    setTagMessage(null)
    // 初始值在本 effect 里才写入，晚于 Radix 打开时的自动聚焦；等一帧让值先进入 DOM 再聚焦名称输入框。
    const frame = requestAnimationFrame(() => {
      nameRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, account, template, createSiteId, fixedSiteId])

  // 打开、关闭或切换目标时丢弃在途检查与确认结果，避免旧响应落到新表单上。
  useEffect(() => {
    impactFlow.reset()
  }, [open, account, template, createSiteId, fixedSiteId, impactFlow.reset])

  useEffect(() => () => impactFlow.dispose(), [impactFlow.dispose])

  // 程序化关闭当前轮次（保存成功或零改动）：先标记本轮已结束再通知外部。
  const closeRound = () => {
    roundClosedRef.current = roundRef.current
    onOpenChange(false)
  }

  const mutation = useMutation({
    // 断网时立即以请求失败收场，在表单内报错；不挂起等待重连后静默提交。
    networkMode: 'always',
    mutationFn: async (variables: AccountFormSubmit) => {
      if (variables.mode === 'edit') return updateAccount(variables.accountId, variables.input)
      const row = await createAccount(variables.input)
      // 快捷新建：先精确取消未筛选整表在途旧请求并等取消结算，再交还创建结果记录基线，
      // 避免旧快照迟到后被当成创建后的权威刷新。其他调用方保持原行为。
      if (quickCreateMode) await cancelStaleUnfilteredAccountsRequest(queryClient)
      return row
    },
    onSuccess: (row, variables) => {
      const refreshCaches = () => {
        // 写成功即并行刷新列表、标签候选与站点候选（账号挂的站点决定「全部站点」下拉内容）；
        // 不等刷新完成再关窗，刷新断网也不会把弹窗锁在提交态。
        void refreshAccountsAfterQuickCreate(queryClient)
        void queryClient.invalidateQueries({ queryKey: accountTagsQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountSitesQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountEmailsQueryKey })
        // 站点关联变化会让站点列表的账号数过期：标记 sites 前缀，回到站点页即重取；
        // refetchType 'none' 不触发立即取数，不给正打开的表单（订阅整表站点候选）添请求。
        if (changesSiteCounts(variables)) void invalidateSiteCounts(queryClient)
        // 账号站点集合变化可能触发 0020 清空域名上的账号关联（含首次挂站点）；写成功后失效域名缓存。
        if (variables.mode === 'edit' && variables.input.site_ids !== undefined) {
          void queryClient.invalidateQueries({ queryKey: domainsQueryKey })
        }
      }
      if (quickCreateMode && variables.mode === 'create') {
        // 先交还创建响应让外层记录整表同步基线并回填草稿，再在后台启动刷新；
        // 上一轮会话或已关闭会话的迟到响应只刷新缓存，不通知、不关闭新会话。
        if (variables.round === roundRef.current) {
          impactFlow.clearConfirm()
          notifyAccountCreated(row)
          onCreated?.(row)
        }
        refreshCaches()
        if (variables.round === roundRef.current) closeRound()
        return
      }
      refreshCaches()
      if (variables.round !== roundRef.current) return
      impactFlow.clearConfirm()
      if (variables.mode === 'edit') {
        notifyAccountUpdated(row)
      } else {
        notifyAccountCreated(row)
        onCreated?.(row)
      }
      closeRound()
    },
    onError: (error: unknown, variables) => {
      if (variables.round !== roundRef.current) return
      impactFlow.clearConfirm()
      // 404 说明目标账号已被删除：刷新列表、标签候选、站点候选与邮箱候选；其站点关联也随之消失，
      // 站点列表的账号数一并标记过期；草稿保留、弹窗不关，可直接修改后重试。
      if (error instanceof ApiError && error.status === 404) {
        void queryClient.invalidateQueries({ queryKey: accountsQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountTagsQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountSitesQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountEmailsQueryKey })
        void invalidateSiteCounts(queryClient)
      }
      // 401 由全局会话过期处理接管，不再叠加表单内的业务失败提示。
      if (error instanceof ApiError && error.status === 401) return
      setMessage(describeAccountError(error, '保存失败'))
    },
    onSettled: () => {
      submittingRef.current = false
      impactFlow.settle()
    },
  })

  const busy = mutation.isPending || impactFlow.isBusy()
  const userActionsBlocked = () =>
    submittingRef.current || mutation.isPending || impactFlow.isBusy()
  // 外层关闭与提交还要避开快捷新建站点弹窗打开期间，避免 Esc/遮罩/取消或回车误关误提交外层。
  const outerCloseBlocked = () => userActionsBlocked() || siteDialogOpen
  /** 检查、确认与真正写入期间阻止任何草稿变更，保证预览、确认与写入同一份输入。 */
  const editDraft = (updater: (prev: AccountFormValues) => AccountFormValues) => {
    if (userActionsBlocked()) return false
    setValues(updater)
    return true
  }

  // 用户关闭的统一入口（右上角 × / Esc / 遮罩 / 取消都经 Dialog 根级走到这里）：
  // 检查或提交中一律拦截，其余情况结束当前轮次，防止关闭动画期间再次提交。
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      if (outerCloseBlocked()) return
      roundClosedRef.current = roundRef.current
      siteDialogRoundRef.current = null
      setSiteDialogOpen(false)
    }
    onOpenChange(next)
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!open || roundClosedRef.current === roundRef.current || outerCloseBlocked()) {
      return
    }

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

    if (account) {
      // 编辑只发真正变化的字段；全部未变时不发空 PATCH（后端会 400），直接关闭。
      const plan = planAccountEditSubmit(account, next, roundRef.current)
      if (plan.kind === 'unchanged') {
        closeRound()
        return
      }
      if (plan.kind === 'direct') {
        submittingRef.current = true
        mutation.mutate(plan.submit)
        return
      }
      captureReturnFocus()
      impactFlow.request(plan.request)
      return
    }
    submittingRef.current = true
    mutation.mutate({ mode: 'create', input: toAccountInput(next), round: roundRef.current })
  }

  const newSiteDialogEnabled = !nested && renderNewSiteDialog != null

  const openNewSiteDialog = () => {
    if (!newSiteDialogEnabled || siteDialogOpen || userActionsBlocked()) return
    const selected = new Set(values.siteIds)
    if (fixedSiteId != null) selected.add(fixedSiteId)
    if (selected.size >= ACCOUNT_SITES_MAX) return
    siteDialogRoundRef.current = roundRef.current
    setSiteDialogOpen(true)
  }

  const handleNewSiteDialogOpenChange = (next: boolean) => {
    if (!next && userActionsBlocked()) return
    if (!next) siteDialogRoundRef.current = null
    setSiteDialogOpen(next)
  }

  // 新站点已由快捷弹窗独立保存：只把创建返回值并入当前账号草稿，不改账号的其他输入，
  // 也不自动保存账号；外层取消不会回滚已建站点。上一轮会话或已关闭会话的迟到回调直接丢弃。
  const handleSiteCreated = (site: SiteRow) => {
    if (siteDialogRoundRef.current !== roundRef.current) return
    if (userActionsBlocked()) return
    // 快捷新建流程已在交还回调前取消并等旧整表请求结束：此刻读到的成功更新次数
    // 只包含创建前的快照；创建后的刷新在回调之后才启动，成功写入会让计数超过基线。
    const tableUpdateCountAtCreation = getUnfilteredCardSitesUpdateCount(queryClient)
    setValues((prev) => addCreatedSite(prev, site.id, fixedSiteId))
    setCreatedSites((prev) => [
      ...prev.filter((entry) => entry.site.id !== site.id),
      { site, tableUpdateCountAtCreation },
    ])
  }

  const handleNewSiteCloseAutoFocus = (event: Event) => {
    event.preventDefault()
    newSiteButtonRef.current?.focus()
  }

  const clearError = (field: AccountFormField) => {
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev))
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          closeDisabled={busy || undefined}
          onEscapeKeyDown={(event) => {
            if (outerCloseBlocked()) event.preventDefault()
          }}
          onInteractOutside={(event) => {
            if (outerCloseBlocked()) event.preventDefault()
          }}
          className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg md:max-w-xl"
        >
          <div className="shrink-0 border-b border-border/70 px-5 py-4">
            <DialogHeader className="pr-8">
              <DialogTitle>{editing ? '编辑账号' : '新建账号'}</DialogTitle>
              <DialogDescription className="sr-only">
                填写账号名称、登录账号、绑定邮箱、所属站点、标签、密码库位置与备注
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
                  readOnly={busy}
                  onChange={(event) => {
                    if (!editDraft((prev) => ({ ...prev, name: event.target.value }))) return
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
                  readOnly={busy}
                  onChange={(event) => {
                    if (!editDraft((prev) => ({ ...prev, identifier: event.target.value }))) return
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
                  readOnly={busy}
                  onChange={(event) => {
                    if (!editDraft((prev) => ({ ...prev, email: event.target.value }))) return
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
              <AccountSitePicker
                siteIds={values.siteIds}
                fixedSite={
                  fixedSiteId != null ? { id: fixedSiteId, name: fixedSite?.name } : undefined
                }
                createdSites={createdSites}
                open={open}
                busy={busy}
                onNewSite={newSiteDialogEnabled ? openNewSiteDialog : undefined}
                newSiteButtonRef={newSiteButtonRef}
                onAdd={(siteId) => {
                  if (fixedSiteId != null && siteId === fixedSiteId) return
                  editDraft((prev) =>
                    prev.siteIds.includes(siteId) || prev.siteIds.length >= ACCOUNT_SITES_MAX
                      ? prev
                      : { ...prev, siteIds: [...prev.siteIds, siteId] },
                  )
                }}
                onRemove={(siteId) => {
                  if (fixedSiteId != null && siteId === fixedSiteId) return
                  editDraft((prev) => ({
                    ...prev,
                    siteIds: prev.siteIds.filter((id) => id !== siteId),
                  }))
                }}
              />
              <AccountTagInput
                tags={values.tags}
                tagInput={values.tagInput}
                error={tagMessage}
                inputRef={tagInputRef}
                suggestions={tagsQuery.data?.tags}
                queryError={tagsQuery.isError}
                retrying={tagsRetry.retrying}
                onRetry={tagsRetry.retry}
                onChange={(tags, tagInput) => editDraft((prev) => ({ ...prev, tags, tagInput }))}
                onTagsChange={(tags) => editDraft((prev) => ({ ...prev, tags }))}
                onTagInputChange={(tagInput) => editDraft((prev) => ({ ...prev, tagInput }))}
                onErrorChange={(error) => {
                  if (userActionsBlocked()) return
                  setTagMessage(error)
                }}
              />
              <div className="space-y-1.5">
                <Label htmlFor="account-form-password-location">密码库位置</Label>
                <Input
                  id="account-form-password-location"
                  ref={passwordLocationRef}
                  value={values.passwordLocation}
                  readOnly={busy}
                  onChange={(event) => {
                    if (
                      !editDraft((prev) => ({
                        ...prev,
                        passwordLocation: event.target.value,
                      }))
                    )
                      return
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
                <p
                  id="account-form-password-location-help"
                  className="text-xs text-muted-foreground"
                >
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
                  readOnly={busy}
                  onChange={(event) => {
                    if (!editDraft((prev) => ({ ...prev, notes: event.target.value }))) return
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
                  onCheckedChange={(checked) => {
                    editDraft((prev) => ({ ...prev, isActive: checked }))
                  }}
                  aria-label="启用该账号"
                  aria-disabled={busy || undefined}
                  className={cn(busy && 'cursor-not-allowed opacity-50')}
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
                aria-disabled={busy || undefined}
                className={cn(
                  'h-10 w-full touch-manipulation sm:h-8 sm:w-auto',
                  busy && 'opacity-50',
                )}
                onClick={() => handleOpenChange(false)}
              >
                取消
              </Button>
              <Button
                type="submit"
                aria-disabled={busy || undefined}
                className={cn(
                  'h-10 w-full touch-manipulation sm:h-8 sm:w-auto',
                  busy && 'opacity-50',
                )}
              >
                {mutation.isPending
                  ? '保存中…'
                  : impactFlow.checking
                    ? '检查中…'
                    : editing
                      ? '保存'
                      : '新建'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {/* 快捷新建站点弹窗挂在账号表单之外：提交事件不会冒泡到外层表单，nested 时也绝不渲染。 */}
      {!nested && renderNewSiteDialog
        ? renderNewSiteDialog({
            open: open && siteDialogOpen,
            onOpenChange: handleNewSiteDialogOpenChange,
            onCreated: handleSiteCreated,
            onCloseAutoFocus: handleNewSiteCloseAutoFocus,
          })
        : null}
      <DomainImpactDialog
        open={open && impactFlow.confirmOpen}
        impacts={impactFlow.impacts}
        pending={mutation.isPending}
        onOpenChange={(next) => {
          if (!next) impactFlow.cancel()
        }}
        onConfirm={() => impactFlow.confirm()}
        onCloseAutoFocus={handleImpactCloseAutoFocus}
      />
    </>
  )
}
