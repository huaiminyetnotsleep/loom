import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  accountSitesQueryKey,
  accountsQueryKey,
  createSite,
  domainsQueryKey,
  listSiteCategories,
  setSiteAccounts,
  siteCategoriesQueryKey,
  sitesQueryKey,
  updateSite,
} from '@/api'
import type { AccountRow, SiteRow } from '@/api'
import { SITE_NOTES_MAX_LENGTH } from '@loom/contracts/sites'
import { ApiError } from '@/api/client'
import { cn } from '@/lib/utils'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { allAccountsQueryKey, useAccountAllAccounts } from '@/components/accounts/use-account-all'
import { invalidateSiteCounts } from '@/components/accounts/invalidate-site-counts'
import { AccountFormDialogCore } from '@/components/accounts/AccountFormDialogCore'
import { DomainImpactDialog } from '@/components/domains/DomainImpactDialog'
import {
  DOMAIN_IMPACT_CHECK_FAILED_MESSAGE,
  SiteImpactBlockedError,
  checkSiteDomainImpact,
} from '@/components/domains/domain-account-impact'
import { useImpactSaveFlow } from '@/components/domains/impact-save-flow'
import { useQueryRetry } from '@/components/shared/use-query-retry'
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
import { Textarea } from '@/components/ui/textarea'
import { SiteAccountPicker } from './SiteAccountPicker'
import type { SiteAccountPickerStatus } from './SiteAccountPicker'
import { SiteIcon } from './SiteIcon'
import { previewIconUrl, previewSiteUrl } from './site-icon'
import { describeSiteAccountsSaveError, describeSiteError } from './site-errors'
import {
  notifySiteAccountsNotFound,
  notifySiteAccountsSaveFailed,
  notifySiteCreated,
  notifySiteUpdated,
} from './site-toast'
import type { SiteAccountsSaveOutcome } from './site-toast'
import {
  cancelStaleUnfilteredSitesRequest,
  refreshSitesAfterQuickCreate,
} from './site-quick-create-refresh'
import { initialFormValues, siteFieldsChanged, toSiteInput, validateSiteForm } from './site-form'
import type { SiteFormField, SiteFormErrors, SiteFormValues } from './site-form'
import {
  canAddSiteAccount,
  canManageSiteAccounts,
  initialSiteAccountIds,
  isSiteAccountsQueryFresh,
  planSiteSubmit,
  siteAccountsQueryStatus,
  withCreatedSiteAccount,
} from './site-form-accounts'
import type { SiteFormSubmit, SiteSaveRequest } from './site-form-accounts'

/** 字段顺序；提交校验失败时按此顺序聚焦第一个出错的输入框。 */
const FIELD_ORDER: SiteFormField[] = ['name', 'url', 'category', 'iconUrl', 'notes']

/** 预览地址跟随输入的防抖时长；期间不更新预览、不发图片请求。 */
const SITE_PREVIEW_DEBOUNCE_MS = 500

/** 账号整表还没加载时的稳定空数组，避免 effect 依赖每次渲染都变。 */
const EMPTY_ACCOUNTS: readonly AccountRow[] = []

type SiteSaveSiteOutcome = 'none' | 'updated' | 'created'

type SiteSaveOutcome =
  | { kind: 'unchanged' }
  | { kind: 'saved'; row: SiteRow }
  | { kind: 'accounts_not_found' }
  | {
      kind: 'roster_save_failed'
      siteOutcome: SiteSaveSiteOutcome
      row: SiteRow | null
      error: unknown
    }

export interface SiteFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 传入时为编辑该站点，缺省为新建。 */
  site?: SiteRow | null
  /** 编辑成功后回调更新后的站点；页面借此同步勾选里的名称与网址快照。 */
  onUpdated?: (site: SiteRow) => void
  /** 新建成功后回调服务端返回的站点行（含准确 id 与名称）；编辑、取消与失败不触发。 */
  onCreated?: (site: SiteRow) => void
  /**
   * 快捷新建模式（仅新建生效）：隐藏整个账号管理区，不请求账号整表、不做名单检查与保存，
   * 也不提供嵌套的新建账号入口；站点名称、网址、分类、图标与备注等行为保持不变。
   */
  quickCreate?: boolean
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

export function SiteFormDialog({
  open,
  onOpenChange,
  site,
  onUpdated,
  onCreated,
  quickCreate = false,
  onCloseAutoFocus,
}: SiteFormDialogProps) {
  const queryClient = useQueryClient()
  const editing = site != null
  const quickCreateMode = quickCreate && !editing

  const [values, setValues] = useState<SiteFormValues>(initialFormValues)
  const [errors, setErrors] = useState<SiteFormErrors>({})
  const [message, setMessage] = useState<string | null>(null)
  const [accountIds, setAccountIds] = useState<number[]>([])
  const [baselineAccountIds, setBaselineAccountIds] = useState<number[]>([])
  const [rosterEstablished, setRosterEstablished] = useState(false)
  const [accountDialogOpen, setAccountDialogOpen] = useState(false)

  const nameRef = useRef<HTMLInputElement>(null)
  const urlRef = useRef<HTMLInputElement>(null)
  const categoryRef = useRef<HTMLInputElement>(null)
  const iconUrlRef = useRef<HTMLInputElement>(null)
  const notesRef = useRef<HTMLTextAreaElement>(null)
  const newAccountButtonRef = useRef<HTMLButtonElement>(null)
  const fieldRefs: Record<SiteFormField, { current: { focus(): void } | null }> = {
    name: nameRef,
    url: urlRef,
    category: categoryRef,
    iconUrl: iconUrlRef,
    notes: notesRef,
  }

  // 提交进行中的重复触发用 ref 同步拦截：state 更新前的第二次触发拦不住。
  const submittingRef = useRef(false)
  // 每次打开递增的轮次：编辑初值只在当前轮次首次完整加载后建立一次，
  // 之后整表刷新只更新显示，不覆盖草稿名单。
  const openSessionRef = useRef(0)
  const rosterSessionRef = useRef(0)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  // 快捷新建等场景下保证新建成功回调每次打开只触发一次。
  const createdNotifiedRef = useRef(false)

  const impactFlow = useImpactSaveFlow<SiteSaveRequest>({
    check: async ({ check }) => {
      const plan = await checkSiteDomainImpact(check)
      if (plan.kind === 'blocked') throw new SiteImpactBlockedError(plan.message)
      return plan.kind === 'confirm' ? plan.impacts : []
    },
    save: ({ submit }) => {
      submittingRef.current = true
      mutation.mutate(submit)
    },
    onCheckFailed: (error) => {
      if (error instanceof SiteImpactBlockedError) {
        // 站点名单或账号与整表缓存不一致被拦截：让整表账号缓存失效，按提示重开时拿到新基准。
        void queryClient.invalidateQueries({ queryKey: allAccountsQueryKey })
        setMessage(error.message)
        return
      }
      setMessage(DOMAIN_IMPACT_CHECK_FAILED_MESSAGE)
    },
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

  // 分类快捷按钮的数据只在弹窗打开时请求；加载失败时按钮不显示，也不影响填表单。
  const categoriesQuery = useQuery({
    queryKey: siteCategoriesQueryKey,
    queryFn: listSiteCategories,
    enabled: open,
  })

  // 账号整表（含停用）只在弹窗打开且不是快捷新建时请求；用于编辑初值、已选显示名与添加候选。
  const accountsQuery = useAccountAllAccounts({ enabled: open && !quickCreateMode })
  const accountsRetry = useQueryRetry(accountsQuery)
  const accounts = accountsQuery.data?.rows ?? EMPTY_ACCOUNTS
  const accountsStatus = siteAccountsQueryStatus({
    data: accountsQuery.data,
    isError: accountsQuery.isError,
    isFetching: accountsQuery.isFetching,
  })
  // 初始基准只从本次完整新取回的数据建立：过期缓存（含正在重取）绝不先锁定基准。
  const accountsFresh = isSiteAccountsQueryFresh({
    data: accountsQuery.data,
    isSuccess: accountsQuery.isSuccess,
    isError: accountsQuery.isError,
    isFetching: accountsQuery.isFetching,
    isStale: accountsQuery.isStale,
  })

  // 预览用的地址只跟随「停下来」的输入：停止输入 500ms 后才更新，值清空立即更新；
  // 名称不防抖、实时跟随。否则逐字输入时每敲一个字符预览就可能对一个中间地址发图片请求。
  const [debouncedUrl, setDebouncedUrl] = useDebouncedValue(values.url, SITE_PREVIEW_DEBOUNCE_MS)
  const [debouncedIconUrl, setDebouncedIconUrl] = useDebouncedValue(
    values.iconUrl,
    SITE_PREVIEW_DEBOUNCE_MS,
  )

  // 每次打开时按目标站点重置：编辑取当前值，新建清空；同时清掉上次的校验与请求错误。
  useEffect(() => {
    if (!open) return
    openSessionRef.current += 1
    rosterSessionRef.current = 0
    createdNotifiedRef.current = false
    const initial = initialFormValues(site)
    setValues(initial)
    // 预览的防抖值直接取本次初始值：打开编辑弹窗时预览立刻是本站点的图标，
    // 也不会把上一次弹窗留下的网址在这 500ms 里闪出来。
    setDebouncedUrl(initial.url.trim())
    setDebouncedIconUrl(initial.iconUrl.trim())
    setErrors({})
    setMessage(null)
    setAccountDialogOpen(false)
    setAccountIds([])
    setBaselineAccountIds([])
    if (site) {
      setRosterEstablished(false)
    } else {
      setRosterEstablished(true)
      rosterSessionRef.current = openSessionRef.current
    }
    // 初始值在本 effect 里才写入，晚于 Radix 打开时的自动聚焦；等一帧让值先进入 DOM 再聚焦名称输入框。
    const frame = requestAnimationFrame(() => {
      nameRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, site])

  // 打开、关闭或切换站点时丢弃在途检查与确认结果，避免旧响应落到新表单上。
  useEffect(() => {
    impactFlow.reset()
  }, [open, site, impactFlow.reset])

  useEffect(() => () => impactFlow.dispose(), [impactFlow.dispose])

  // 编辑时，等整表账号完整新取回成功后建立初值与基准；之后就绪状态下的刷新不覆盖草稿。
  useEffect(() => {
    if (!open || !site) return
    if (rosterSessionRef.current === openSessionRef.current) return
    if (!accountsFresh) return
    const initialIds = initialSiteAccountIds(accounts, site.id)
    setAccountIds(initialIds)
    setBaselineAccountIds(initialIds)
    setRosterEstablished(true)
    rosterSessionRef.current = openSessionRef.current
  }, [open, site, accountsFresh, accounts])

  const mutation = useMutation({
    mutationFn: async (variables: SiteFormSubmit): Promise<SiteSaveOutcome> => {
      const input = toSiteInput(variables.values)
      let row: SiteRow | null = null
      let siteOutcome: SiteSaveSiteOutcome = 'none'
      let targetSiteId: number
      if (variables.site) {
        targetSiteId = variables.site.id
        if (variables.writeFields) {
          row = await updateSite(variables.site.id, input)
          siteOutcome = 'updated'
        }
      } else {
        row = await createSite(input)
        targetSiteId = row.id
        siteOutcome = 'created'
      }

      if (quickCreateMode) {
        // 快捷新建只写站点本身：先取消未筛选整表可能仍在途的旧请求并等它结算，
        // 让调用方记录同步基线后，再由成功回调启动创建后的全新刷新；旧请求不会在创建后回写。
        if (siteOutcome === 'created' && row) {
          await cancelStaleUnfilteredSitesRequest(queryClient)
          return { kind: 'saved', row }
        }
        return { kind: 'unchanged' }
      }

      // 快捷新建已在上面提前返回；普通新建与编辑照常处理极少数需要保存的账号名单。
      const putAccountIds = variables.putAccountIds
      const shouldPut = putAccountIds !== null
      if (siteOutcome === 'none' && !shouldPut) return { kind: 'unchanged' }

      let putFailed = false
      let putError: unknown = undefined
      if (putAccountIds !== null) {
        try {
          await setSiteAccounts(targetSiteId, { account_ids: putAccountIds })
        } catch (error) {
          putFailed = true
          putError = error
        }
      }

      const isNotFound = putFailed && putError instanceof ApiError && putError.status === 404
      const invalidations: Promise<unknown>[] = []
      let sitesInvalidated = false
      const invalidateSites = () => {
        if (sitesInvalidated) return
        sitesInvalidated = true
        invalidations.push(queryClient.invalidateQueries({ queryKey: sitesQueryKey }))
      }

      if (siteOutcome !== 'none') {
        invalidateSites()
        invalidations.push(queryClient.invalidateQueries({ queryKey: siteCategoriesQueryKey }))
      }
      if (shouldPut) {
        // 只要实际尝试过名单 PUT（成功、部分生效或失败），账号挂载关系就可能变化：
        // 账号、站点计数与域名上因 0020 触发器被清空的账号列都需要重新取数。
        invalidations.push(queryClient.invalidateQueries({ queryKey: accountsQueryKey }))
        invalidations.push(queryClient.invalidateQueries({ queryKey: accountSitesQueryKey }))
        invalidations.push(invalidateSiteCounts(queryClient))
        // 即使站点字段没改，也要让正在展示的站点列表重新取数刷新账号数。
        invalidateSites()
        invalidations.push(queryClient.invalidateQueries({ queryKey: domainsQueryKey }))
      }
      // 等缓存刷新完成再结算关闭，避免焦点还给一行即将变更的旧数据。
      await Promise.all(invalidations)

      if (isNotFound) return { kind: 'accounts_not_found' }
      if (putFailed) {
        return {
          kind: 'roster_save_failed',
          siteOutcome,
          row: siteOutcome === 'updated' ? row : null,
          error: putError,
        }
      }
      const savedRow = row ?? variables.site
      if (savedRow === null) return { kind: 'unchanged' }
      return { kind: 'saved', row: savedRow }
    },
    onSuccess: (result, variables) => {
      impactFlow.clearConfirm()
      const editingMode = variables.site != null
      if (result.kind === 'unchanged') {
        onOpenChange(false)
        return
      }
      if (result.kind === 'saved') {
        if (editingMode) {
          notifySiteUpdated(result.row.name)
          onUpdated?.(result.row)
        } else {
          notifySiteCreated(result.row.name)
          if (!createdNotifiedRef.current) {
            createdNotifiedRef.current = true
            onCreated?.(result.row)
            // 快捷新建不等待站点整表刷新：先交还创建响应让外层记录基线并回填草稿，
            // 再在后台启动创建后的刷新；外层立即展示新站点，失败或重试中仍可重选。
            if (quickCreateMode) void refreshSitesAfterQuickCreate(queryClient)
          }
        }
        onOpenChange(false)
        return
      }
      if (result.kind === 'accounts_not_found') {
        notifySiteAccountsNotFound()
        onOpenChange(false)
        return
      }
      // 名单保存失败但站点仍在：只有站点字段确实写入过才同步更新后的行；
      // 按真实写入结果选文案，不把「只改名单」说成站点信息已保存。
      if (result.siteOutcome === 'updated' && result.row) onUpdated?.(result.row)
      const outcome: SiteAccountsSaveOutcome =
        result.siteOutcome === 'created'
          ? 'created'
          : result.siteOutcome === 'updated'
            ? 'updated'
            : 'roster_only'
      notifySiteAccountsSaveFailed(outcome, describeSiteAccountsSaveError(result.error))
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      impactFlow.clearConfirm()
      // 与账号、域名表单的 404 行为一致：目标站点已被别处删除时刷新受影响的缓存，
      // 但保留弹窗与草稿显示错误，允许用户自行关闭。
      if (error instanceof ApiError && error.status === 404) {
        void queryClient.invalidateQueries({ queryKey: sitesQueryKey })
        void queryClient.invalidateQueries({ queryKey: siteCategoriesQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountsQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountSitesQueryKey })
        void invalidateSiteCounts(queryClient)
        void queryClient.invalidateQueries({ queryKey: domainsQueryKey })
      }
      setMessage(describeSiteError(error, '保存失败'))
    },
    onSettled: () => {
      submittingRef.current = false
      impactFlow.settle()
    },
  })

  const busy = mutation.isPending || impactFlow.isBusy()
  const userActionsBlocked = () =>
    submittingRef.current || mutation.isPending || impactFlow.isBusy()
  const outerCloseBlocked = () => userActionsBlocked() || accountDialogOpen
  /** 检查、确认与真正写入期间阻止任何草稿变更，保证预览、确认与写入同一份输入。 */
  const editValues = (updater: (prev: SiteFormValues) => SiteFormValues) => {
    if (userActionsBlocked()) return false
    setValues(updater)
    return true
  }
  const rosterEditable = canManageSiteAccounts({
    editing,
    accountsStatus,
    rosterEstablished,
  })
  // 编辑时基准还没建立的短暂时刻也按加载中展示，避免误以为名单可操作。
  const pickerStatus: SiteAccountPickerStatus =
    editing && !rosterEstablished && accountsStatus === 'ready' ? 'loading' : accountsStatus

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!open || outerCloseBlocked()) return
    const nextErrors = validateSiteForm(values)
    const firstField = FIELD_ORDER.find((field) => nextErrors[field])
    if (firstField) {
      setErrors(nextErrors)
      fieldRefs[firstField].current?.focus()
      return
    }
    const editingCurrent = site != null
    const fieldsChanged = site ? siteFieldsChanged(values, site) : true
    const plan = planSiteSubmit({
      editing: editingCurrent,
      site: site ?? null,
      values,
      fieldsChanged,
      accountIds: quickCreateMode ? [] : accountIds,
      baselineAccountIds: editingCurrent ? baselineAccountIds : [],
      rosterEstablished: editingCurrent ? rosterEstablished : true,
      accountsStatus,
    })
    if (plan.kind === 'blocked') {
      setMessage(plan.message)
      return
    }
    setMessage(null)
    if (plan.kind === 'direct') {
      submittingRef.current = true
      mutation.mutate(plan.submit)
      return
    }
    // 任何名单 PUT 之前都要先检查这次保存会不会触发 0020 清空域名账号；
    // 没有影响时检查流程会直接按原载荷保存。
    captureReturnFocus()
    impactFlow.request(plan.request)
  }

  // 用户关闭的统一入口（右上角 × / Esc / 遮罩 / 取消都经 Dialog 根级或按钮走到这里）：
  // 保存中或嵌套账号弹窗打开时拦截，避免迟到响应或误关外层丢失草稿。
  const handleOpenChange = (next: boolean) => {
    if (!next && outerCloseBlocked()) return
    onOpenChange(next)
  }

  const addAccount = (accountId: number) => {
    if (userActionsBlocked() || !rosterEditable) return
    setAccountIds((prev) =>
      prev.includes(accountId) || !canAddSiteAccount(prev) ? prev : [...prev, accountId],
    )
  }

  const removeAccount = (accountId: number) => {
    if (userActionsBlocked() || !rosterEditable) return
    setAccountIds((prev) => prev.filter((id) => id !== accountId))
  }

  const openNewAccountDialog = () => {
    if (quickCreateMode || userActionsBlocked() || !rosterEditable) return
    if (!canAddSiteAccount(accountIds)) return
    setAccountDialogOpen(true)
  }

  const handleAccountDialogOpenChange = (next: boolean) => {
    if (!next && userActionsBlocked()) return
    setAccountDialogOpen(next)
  }

  const handleAccountCreated = (account: AccountRow) => {
    const next = withCreatedSiteAccount(
      { accountIds, baselineAccountIds, editingSiteId: site?.id ?? null },
      account,
    )
    setAccountIds(next.accountIds)
    setBaselineAccountIds(next.baselineAccountIds)
  }

  const handleAccountDialogCloseAutoFocus = (event: Event) => {
    event.preventDefault()
    newAccountButtonRef.current?.focus()
  }

  // 备注用 maxLength 拦截超长输入，校验函数里的长度规则作为兜底。
  const clearError = (field: SiteFormField) => {
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev))
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          closeDisabled={busy || undefined}
          // 保存中或嵌套账号弹窗打开时不允许 Esc 或点遮罩关闭：迟到的响应会落到下一次打开的表单上，
          // 嵌套弹窗打开时点它也可能被外层误判为「点在外面」。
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
              <DialogTitle>{editing ? '编辑站点' : '新建站点'}</DialogTitle>
              <DialogDescription className="sr-only">
                {quickCreateMode
                  ? '填写站点名称、网站地址、分类、图标地址与备注'
                  : '填写站点名称、网站地址、分类、图标地址、备注与账号'}
              </DialogDescription>
            </DialogHeader>
          </div>
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="space-y-1.5">
                <Label htmlFor="site-form-name">名称</Label>
                <Input
                  id="site-form-name"
                  ref={nameRef}
                  value={values.name}
                  readOnly={busy}
                  onChange={(event) => {
                    if (!editValues((prev) => ({ ...prev, name: event.target.value }))) return
                    clearError('name')
                  }}
                  aria-invalid={errors.name ? true : undefined}
                  aria-describedby={errors.name ? 'site-form-name-error' : undefined}
                  placeholder="例如 Cloudflare、V2EX"
                  className="h-10 sm:h-8"
                />
                {errors.name && (
                  <p id="site-form-name-error" className="text-sm text-destructive">
                    {errors.name}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="site-form-url">网站地址</Label>
                <Input
                  id="site-form-url"
                  ref={urlRef}
                  value={values.url}
                  readOnly={busy}
                  onChange={(event) => {
                    if (!editValues((prev) => ({ ...prev, url: event.target.value }))) return
                    clearError('url')
                  }}
                  aria-invalid={errors.url ? true : undefined}
                  aria-describedby={errors.url ? 'site-form-url-error' : undefined}
                  placeholder="https://example.com"
                  className="h-10 sm:h-8"
                />
                {errors.url && (
                  <p id="site-form-url-error" className="text-sm text-destructive">
                    {errors.url}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="site-form-category">分类（选填）</Label>
                <Input
                  id="site-form-category"
                  ref={categoryRef}
                  value={values.category}
                  readOnly={busy}
                  onChange={(event) => {
                    if (!editValues((prev) => ({ ...prev, category: event.target.value }))) return
                    clearError('category')
                  }}
                  aria-invalid={errors.category ? true : undefined}
                  aria-describedby={errors.category ? 'site-form-category-error' : undefined}
                  placeholder="可选，例如 论坛、工具"
                  className="h-10 sm:h-8"
                />
                {errors.category && (
                  <p id="site-form-category-error" className="text-sm text-destructive">
                    {errors.category}
                  </p>
                )}
                {categoriesQuery.data && categoriesQuery.data.categories.length > 0 && (
                  <div role="group" className="flex flex-wrap gap-1.5 pt-0.5" aria-label="已建分类">
                    {categoriesQuery.data.categories.map(({ name }) => {
                      const pressed = values.category.trim() === name
                      return (
                        <Button
                          key={name}
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-pressed={pressed}
                          aria-disabled={busy || undefined}
                          title={name}
                          className={cn(
                            'h-7 max-w-44 px-2.5 text-xs',
                            pressed && 'bg-secondary text-secondary-foreground',
                            busy && 'cursor-not-allowed opacity-50',
                          )}
                          onClick={() => {
                            if (!editValues((prev) => ({ ...prev, category: name }))) return
                            clearError('category')
                            categoryRef.current?.focus()
                          }}
                        >
                          <span className="truncate">{name}</span>
                        </Button>
                      )
                    })}
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="site-form-icon-url">图标地址（选填）</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="site-form-icon-url"
                    ref={iconUrlRef}
                    value={values.iconUrl}
                    readOnly={busy}
                    onChange={(event) => {
                      if (!editValues((prev) => ({ ...prev, iconUrl: event.target.value }))) return
                      clearError('iconUrl')
                    }}
                    aria-invalid={errors.iconUrl ? true : undefined}
                    aria-describedby={errors.iconUrl ? 'site-form-icon-url-error' : undefined}
                    placeholder="可选，留空则自动使用网站图标"
                    className="h-10 flex-1 sm:h-8"
                  />
                  <SiteIcon
                    site={{
                      name: values.name,
                      url: previewSiteUrl(debouncedUrl),
                      icon_url: previewIconUrl(debouncedIconUrl),
                    }}
                  />
                </div>
                {errors.iconUrl && (
                  <p id="site-form-icon-url-error" className="text-sm text-destructive">
                    {errors.iconUrl}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="site-form-notes">备注</Label>
                <Textarea
                  id="site-form-notes"
                  ref={notesRef}
                  value={values.notes}
                  readOnly={busy}
                  onChange={(event) => {
                    editValues((prev) => ({ ...prev, notes: event.target.value }))
                  }}
                  maxLength={SITE_NOTES_MAX_LENGTH}
                  aria-invalid={errors.notes ? true : undefined}
                  aria-describedby={errors.notes ? 'site-form-notes-error' : undefined}
                  className="min-h-20 sm:min-h-16"
                  placeholder="可选，比如用来做什么、怎么访问"
                />
                {errors.notes && (
                  <p id="site-form-notes-error" className="text-sm text-destructive">
                    {errors.notes}
                  </p>
                )}
              </div>
              {!quickCreateMode && (
                <SiteAccountPicker
                  accountIds={accountIds}
                  accounts={accounts}
                  status={pickerStatus}
                  busy={busy}
                  locked={!rosterEditable}
                  onAdd={addAccount}
                  onRemove={removeAccount}
                  onNewAccount={openNewAccountDialog}
                  onRetry={accountsRetry.retry}
                  retrying={accountsRetry.retrying}
                  newAccountButtonRef={newAccountButtonRef}
                />
              )}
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
      {/* 嵌套在 React 树外层表单之外：提交事件不会冒泡到外层站点表单。
          快捷新建属于子弹窗，一层约束下不再渲染更下一层的账号弹窗。 */}
      {!quickCreateMode && (
        <AccountFormDialogCore
          open={open && accountDialogOpen}
          onOpenChange={handleAccountDialogOpenChange}
          createSiteId={site?.id}
          nested
          onCreated={handleAccountCreated}
          onCloseAutoFocus={handleAccountDialogCloseAutoFocus}
        />
      )}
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
