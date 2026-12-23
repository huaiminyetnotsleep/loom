import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DomainCurrency } from '@loom/contracts/domains'
import { createDomain, domainsQueryKey, listTags, tagsQueryKey, updateDomain } from '@/api'
import { ApiError } from '@/api/client'
import { confirmPendingTag } from '@/components/shared/tag-input'
import { FormErrorMessage } from '@/components/shared/FormErrorMessage'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import {
  addTag,
  canQuickCreateAccount,
  getLinkSiteId,
  initialFormValues,
  planDomainSubmit,
  renewalCurrencyFollowsPurchase,
  withCreatedSiteLink,
  withFeeAmount,
  withFeeCurrency,
  withLinkAccountId,
  withLinkSiteId,
} from './domain-form'
import type {
  DomainFeeErrors,
  DomainFeeGroup,
  DomainFormValues,
  DomainLinkGroup,
} from './domain-form'
import { DomainFeeFields } from './DomainFeeFields'
import { DomainLinkFields } from './DomainLinkFields'
import { invalidateDomainSites } from './invalidate-domain-sites'
import { DomainTagInput } from './DomainTagInput'
import type { AccountRow, CreateDomainInput, DomainRow, SiteListRow, SiteRow } from '@/api'
import { splitDomainSaveError, withoutGroupLinkErrors } from './domain-errors'
import type { DomainLinkFieldPath } from './domain-errors'
import { notifyDomainCreated, notifyDomainUpdated } from './domain-toast'
import {
  getUnfilteredAccountsUpdateCount,
  useAccountAllAccounts,
} from '@/components/accounts/use-account-all'
import { getUnfilteredCardSitesUpdateCount, useSiteAllSites } from '@/components/sites/use-site-all'
import { AccountFormDialogCore } from '@/components/accounts/AccountFormDialogCore'
import { SiteFormDialog } from '@/components/sites/SiteFormDialog'
import {
  resolveAccountCandidates,
  resolveFixedSite,
  resolveLinkSummaries,
  resolveSiteCandidates,
} from './domain-link-candidates'
import type { CreatedAccountCandidate, CreatedSiteCandidate } from './domain-link-candidates'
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

const EMPTY_SITES: readonly SiteListRow[] = []
const EMPTY_ACCOUNTS: readonly AccountRow[] = []

type SubDialogKind = 'site' | 'account'

interface SubDialogTarget {
  kind: SubDialogKind
  group: DomainLinkGroup
}

interface ActiveSubDialog extends SubDialogTarget {
  session: number
}

export interface DomainFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 传入时为编辑该域名，缺省为新建。 */
  domain?: DomainRow | null
  /** 新建时可传模板域名（“以此新建”）：沿用其域名与日期，标签与备注留空；编辑时忽略。 */
  template?: DomainRow | null
  /** 编辑成功后的最新记录，用于同步已选域名。 */
  onUpdated?: (domain: DomainRow) => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

export function DomainFormDialog({
  open,
  onOpenChange,
  domain,
  template,
  onUpdated,
  onCloseAutoFocus,
}: DomainFormDialogProps) {
  const queryClient = useQueryClient()
  const editing = domain != null
  // 编辑取当前域名、以此新建取模板：表单初始值与关联概要取同一个来源。
  const source = domain ?? template

  const [values, setValues] = useState<DomainFormValues>(initialFormValues)
  const [message, setMessage] = useState<string | null>(null)
  const [tagMessage, setTagMessage] = useState<string | null>(null)
  // 400 details 归位到关联下拉的文案；键是关联字段的请求体 path。
  const [linkErrors, setLinkErrors] = useState<Partial<Record<DomainLinkFieldPath, string>>>({})
  // 金额校验与 400 归位到费用控件的文案；键是购买/续费组。
  const [feeErrors, setFeeErrors] = useState<DomainFeeErrors>({})
  const [subDialog, setSubDialog] = useState<SubDialogTarget | null>(null)
  // 本次表单会话里快捷新建的站点与账号：创建响应行和当时的整表成功更新次数基线。
  // 创建后的权威刷新尚未成功落地时用来补齐候选与显示概要，不写进整表缓存。
  const [createdSites, setCreatedSites] = useState<CreatedSiteCandidate[]>([])
  const [createdAccounts, setCreatedAccounts] = useState<CreatedAccountCandidate[]>([])

  const tagInputRef = useRef<HTMLInputElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const registrarSiteButtonRef = useRef<HTMLButtonElement>(null)
  const registrarAccountButtonRef = useRef<HTMLButtonElement>(null)
  const dnsSiteButtonRef = useRef<HTMLButtonElement>(null)
  const dnsAccountButtonRef = useRef<HTMLButtonElement>(null)
  const newSiteButtonRefs = { registrar: registrarSiteButtonRef, dns: dnsSiteButtonRef }
  const newAccountButtonRefs = {
    registrar: registrarAccountButtonRef,
    dns: dnsAccountButtonRef,
  }

  // 表单会话号：每次打开/关闭、切换域名或模板时递增，连同子弹窗引用一起隔离
  // 上一会话迟到的快捷新建回调与临时名称。
  const sessionRef = useRef(0)
  const subDialogRef = useRef<ActiveSubDialog | null>(null)
  // 关闭子弹窗后焦点归还的目标：由打开它的对应 + 决定；只在自动聚焦回调里消费。
  const returnFocusRef = useRef<SubDialogTarget | null>(null)

  // 两组下拉与子弹窗共用的整表候选：只在弹窗打开时请求，快捷新建行合并进解析结果。
  const sitesQuery = useSiteAllSites({ filters: {}, enabled: open })
  const accountsQuery = useAccountAllAccounts({ enabled: open })
  const sitesRetry = useQueryRetry(sitesQuery)
  const accountsRetry = useQueryRetry(accountsQuery)
  const tableSites = sitesQuery.data?.sites ?? EMPTY_SITES
  const tableAccounts = accountsQuery.data?.rows ?? EMPTY_ACCOUNTS
  const sitesUpdateCount = sitesQuery.dataUpdateCount ?? 0
  const accountsUpdateCount = accountsQuery.dataUpdateCount ?? 0
  const sites = useMemo(
    () => resolveSiteCandidates(tableSites, createdSites, sitesUpdateCount),
    [tableSites, createdSites, sitesUpdateCount],
  )
  const accounts = useMemo(
    () => resolveAccountCandidates(tableAccounts, createdAccounts, accountsUpdateCount),
    [tableAccounts, createdAccounts, accountsUpdateCount],
  )
  const accountsRef = useRef(accounts)
  useEffect(() => {
    accountsRef.current = accounts
  }, [accounts])
  // 候选可用（数据已返回且没有失败）才按候选判定停用/删除；加载中或加载失败时
  // 改用域名自带的概要显示已选项。
  const sitesReady = sitesQuery.data !== undefined && !sitesQuery.isError
  const accountsReady = accountsQuery.data !== undefined && !accountsQuery.isError
  // 显示概要：优先域名自带概要，选中本次快捷新建的记录时用解析后的候选名称兜底，
  // 普通后台刷新（sites/accounts 变化）不会重置表单草稿。
  const linkSummaries = resolveLinkSummaries(values, source, sites, accounts)

  const tagsQuery = useQuery({ queryKey: tagsQueryKey, queryFn: listTags, enabled: open })
  const tagsRetry = useQueryRetry(tagsQuery)

  // 每次打开/关闭、切换域名或模板时开启新会话：让上一会话迟到的快捷新建回调失效，
  // 并清掉临时新建候选、错误提示与子弹窗状态；关闭状态下不写入表单值。
  useEffect(() => {
    sessionRef.current += 1
    subDialogRef.current = null
    returnFocusRef.current = null
    setSubDialog(null)
    setCreatedSites([])
    setCreatedAccounts([])
    if (!open) return
    setValues(initialFormValues(domain, template))
    setMessage(null)
    setTagMessage(null)
    setLinkErrors({})
    setFeeErrors({})
    // 初始值在本 effect 里才写入，晚于 Radix 打开时的自动聚焦；等一帧让值先进入 DOM，
    // 再聚焦域名输入框并全选，否则全选会落在写入前的空内容上。
    const frame = requestAnimationFrame(() => {
      const input = nameInputRef.current
      if (!input) return
      input.focus()
      // 只在新建时全选，方便“以此新建”直接输入替换；编辑保留原有聚焦行为。
      if (!domain && input.value) input.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, domain, template])

  const mutation = useMutation({
    mutationFn: async (input: CreateDomainInput) => {
      const row = domain ? await updateDomain(domain.id, input) : await createDomain(input)
      // 列表刷新完成后再关闭对话框，避免焦点还给一行即将变更的旧行。
      // 「有域名的站点」下拉不区分这次保存带没带关联，一律失效重取。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: domainsQueryKey }),
        queryClient.invalidateQueries({ queryKey: tagsQueryKey }),
        invalidateDomainSites(queryClient),
      ])
      return row
    },
    onSuccess: (row) => {
      if (editing) {
        notifyDomainUpdated(row.name)
        onUpdated?.(row)
      } else {
        notifyDomainCreated(row.name)
      }
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      // 404 说明目标域名已被别处删除，其关联随之消失：「有域名的站点」一并失效。
      if (error instanceof ApiError && error.status === 404) {
        void invalidateDomainSites(queryClient)
      }
      // 400 details 指向关联下拉或费用控件时把原句显示在对应控件下面，其余情况落回
      // 表单现有的整体错误位置（沿用现有文案规则）。
      const { link, fee, message } = splitDomainSaveError(error, '保存失败')
      setLinkErrors(link)
      setFeeErrors(fee)
      setMessage(message)
    },
  })
  const saving = mutation.isPending

  // 外层关闭统一入口：快捷新建子弹窗打开期间拦截，避免整体关闭把子层请求或草稿一起丢掉。
  const handleOpenChange = (next: boolean) => {
    if (!next && subDialogRef.current !== null) return
    onOpenChange(next)
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    // 外层提交在子弹窗打开期间一律拦截，避免子层操作误提交域名表单。
    if (subDialogRef.current !== null) return
    // 先并入输入框里未确认的标签；出错时聚焦标签输入框并保留输入。
    const pending = confirmPendingTag(values, addTag)
    if (pending.error) {
      setTagMessage(pending.error)
      tagInputRef.current?.focus()
      return
    }
    setMessage(null)
    setLinkErrors({})
    const plan = planDomainSubmit(pending.values)
    if (plan.kind === 'invalid') {
      setFeeErrors(plan.errors)
      return
    }
    setFeeErrors({})
    mutation.mutate(plan.input)
  }

  // 改某一组的费用字段：清掉该组之前的校验/400 文案（旧提示不再对应当前输入）。
  const clearFeeError = (group: DomainFeeGroup) => {
    setFeeErrors((prev) => {
      if (prev[group] === undefined) return prev
      const next = { ...prev }
      delete next[group]
      return next
    })
  }

  // 费用开关只切状态：隐藏金额控件期间草稿留在表单状态里，关掉免费即可恢复。
  const handleFreeChange = (isFree: boolean) => {
    setValues((prev) => ({ ...prev, isFree }))
    setFeeErrors({})
  }

  const handleAmountChange = (group: DomainFeeGroup, amount: string) => {
    setValues((prev) => withFeeAmount(prev, group, amount))
    clearFeeError(group)
  }

  const handleCurrencyChange = (group: DomainFeeGroup, currency: DomainCurrency) => {
    // 购买币种改动用跟随规则带动续费币种时，续费币种的值也变了，旧续费错误同样要清掉。
    const followRenewal = group === 'purchase' && renewalCurrencyFollowsPurchase(values)
    setValues((prev) => withFeeCurrency(prev, group, currency))
    clearFeeError(group)
    if (followRenewal) clearFeeError('renewal')
  }

  // 改某一组的站点或账号：清掉该组下拉下的 400 文案（旧错误不再指向当前选择）。
  const clearGroupLinkErrors = (group: DomainLinkGroup) => {
    setLinkErrors((prev) => withoutGroupLinkErrors(prev, group))
  }

  const handleLinkSiteChange = (group: DomainLinkGroup, siteId: number | null) => {
    setValues((prev) => withLinkSiteId(prev, group, siteId))
    clearGroupLinkErrors(group)
  }

  const handleLinkAccountChange = (group: DomainLinkGroup, accountId: number | null) => {
    setValues((prev) => withLinkAccountId(prev, group, accountId))
    clearGroupLinkErrors(group)
  }

  const openSubDialog = (kind: SubDialogKind, group: DomainLinkGroup) => {
    if (!open || saving || subDialogRef.current !== null) return
    const target: SubDialogTarget = { kind, group }
    subDialogRef.current = { ...target, session: sessionRef.current }
    returnFocusRef.current = target
    setSubDialog(target)
  }

  const openNewSiteDialog = (group: DomainLinkGroup) => {
    openSubDialog('site', group)
  }

  const openNewAccountDialog = (group: DomainLinkGroup) => {
    if (!canQuickCreateAccount(getLinkSiteId(values, group), sites, sitesReady)) return
    openSubDialog('account', group)
  }

  const closeSubDialog = (kind: SubDialogKind) => {
    if (subDialogRef.current?.kind !== kind) return
    subDialogRef.current = null
    setSubDialog(null)
  }

  const handleSiteDialogOpenChange = (next: boolean) => {
    if (!next) closeSubDialog('site')
  }

  const handleAccountDialogOpenChange = (next: boolean) => {
    if (!next) closeSubDialog('account')
  }

  // 新站点已由子弹窗独立保存：只回填触发组，按既有兼容规则保留/清空该组账号，
  // 另存为本次会话的临时候选；不自动提交域名，取消域名也不会回滚已建记录。
  // 子弹窗在交还回调前已取消并等待旧整表请求结束、随后才启动创建后的刷新，
  // 所以此刻读到的成功更新次数就是创建基线，不依赖毫秒时间比较。
  const handleSiteCreated = (site: SiteRow) => {
    const active = subDialogRef.current
    if (!active || active.kind !== 'site' || active.session !== sessionRef.current) return
    const tableUpdateCountAtCreation = getUnfilteredCardSitesUpdateCount(queryClient)
    setCreatedSites((prev) => [
      ...prev.filter((entry) => entry.site.id !== site.id),
      { site, tableUpdateCountAtCreation },
    ])
    setValues((prev) => withCreatedSiteLink(prev, active.group, site.id, accountsRef.current))
    clearGroupLinkErrors(active.group)
  }

  // 新账号已独立保存：只把创建响应回填到触发组，其余草稿与另一组选择不动。
  const handleAccountCreated = (account: AccountRow) => {
    const active = subDialogRef.current
    if (!active || active.kind !== 'account' || active.session !== sessionRef.current) return
    const tableUpdateCountAtCreation = getUnfilteredAccountsUpdateCount(queryClient)
    setCreatedAccounts((prev) => [
      ...prev.filter((entry) => entry.account.id !== account.id),
      { account, tableUpdateCountAtCreation },
    ])
    setValues((prev) => withLinkAccountId(prev, active.group, account.id))
    clearGroupLinkErrors(active.group)
  }

  const handleSubDialogCloseAutoFocus = (kind: SubDialogKind, event: Event) => {
    event.preventDefault()
    // 外层已关闭或另一个子弹窗已经接管时不抢焦点；正常关闭把焦点还给打开它的 +。
    if (!open || subDialogRef.current !== null) return
    const target = returnFocusRef.current
    if (!target || target.kind !== kind) return
    returnFocusRef.current = null
    const buttonRefs = target.kind === 'site' ? newSiteButtonRefs : newAccountButtonRefs
    buttonRefs[target.group].current?.focus()
  }

  // 账号子弹窗固定当前组站点：编号取自表单值，名称优先用解析后的候选（含刚新建的站点），
  // 其次用域名概要里匹配的名称。
  const accountDialogGroup = subDialog?.kind === 'account' ? subDialog.group : null
  const accountFixedSite =
    accountDialogGroup === null
      ? null
      : resolveFixedSite(
          getLinkSiteId(values, accountDialogGroup),
          sites,
          accountDialogGroup === 'registrar' ? linkSummaries.registrarSite : linkSummaries.dnsSite,
        )

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            if (subDialogRef.current !== null) event.preventDefault()
          }}
          onInteractOutside={(event) => {
            if (subDialogRef.current !== null) event.preventDefault()
          }}
          className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg md:max-w-xl"
        >
          <div className="shrink-0 border-b border-border/70 px-5 py-4">
            <DialogHeader className="pr-8">
              <DialogTitle>{editing ? '编辑域名' : '新建域名'}</DialogTitle>
              <DialogDescription className="sr-only">
                填写域名、注册日期、到期日期、费用信息（金额与免费）、注册商与 DNS
                的站点和账号、标签与备注
              </DialogDescription>
            </DialogHeader>
          </div>
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="space-y-1.5">
                <Label htmlFor="domain-form-name">域名</Label>
                <Input
                  id="domain-form-name"
                  ref={nameInputRef}
                  value={values.name}
                  onChange={(event) => setValues((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder="example.com"
                  className="h-10 sm:h-8"
                  required
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="domain-form-registered">注册日期（选填）</Label>
                  <Input
                    id="domain-form-registered"
                    type="date"
                    value={values.registeredOn}
                    onChange={(event) =>
                      setValues((prev) => ({ ...prev, registeredOn: event.target.value }))
                    }
                    className="h-10 sm:h-8"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="domain-form-expires">到期日期</Label>
                  <Input
                    id="domain-form-expires"
                    type="date"
                    value={values.expiresOn}
                    onChange={(event) =>
                      setValues((prev) => ({ ...prev, expiresOn: event.target.value }))
                    }
                    className="h-10 sm:h-8"
                    required
                  />
                </div>
              </div>
              <DomainFeeFields
                values={values}
                errors={feeErrors}
                showFreeHint={
                  domain != null &&
                  !domain.is_free &&
                  (domain.purchase_amount !== null || domain.renewal_amount !== null) &&
                  values.isFree
                }
                onFreeChange={handleFreeChange}
                onAmountChange={handleAmountChange}
                onCurrencyChange={handleCurrencyChange}
              />
              <DomainLinkFields
                values={values}
                summaries={linkSummaries}
                errors={linkErrors}
                onSiteChange={handleLinkSiteChange}
                onAccountChange={handleLinkAccountChange}
                sites={sites}
                accounts={accounts}
                sitesReady={sitesReady}
                accountsReady={accountsReady}
                sitesError={sitesQuery.isError}
                accountsError={accountsQuery.isError}
                sitesRetrying={sitesRetry.retrying}
                accountsRetrying={accountsRetry.retrying}
                onRetrySites={sitesRetry.retry}
                onRetryAccounts={accountsRetry.retry}
                saving={saving}
                onNewSite={openNewSiteDialog}
                onNewAccount={openNewAccountDialog}
                newSiteButtonRefs={newSiteButtonRefs}
                newAccountButtonRefs={newAccountButtonRefs}
              />
              <DomainTagInput
                tags={values.tags}
                tagInput={values.tagInput}
                error={tagMessage}
                inputRef={tagInputRef}
                suggestions={tagsQuery.data?.tags}
                queryError={tagsQuery.isError}
                retrying={tagsRetry.retrying}
                onRetry={tagsRetry.retry}
                onChange={(tags, tagInput) => setValues((prev) => ({ ...prev, tags, tagInput }))}
                onTagsChange={(tags) => setValues((prev) => ({ ...prev, tags }))}
                onTagInputChange={(tagInput) => setValues((prev) => ({ ...prev, tagInput }))}
                onErrorChange={setTagMessage}
              />
              <div className="space-y-1.5">
                <Label htmlFor="domain-form-notes">备注</Label>
                <Textarea
                  id="domain-form-notes"
                  value={values.notes}
                  onChange={(event) =>
                    setValues((prev) => ({ ...prev, notes: event.target.value }))
                  }
                  maxLength={2000}
                  className="min-h-20 sm:min-h-16"
                  placeholder="可选，比如在哪注册、怎么续费"
                />
              </div>
            </div>
            <FormErrorMessage message={message} />
            <div className="grid shrink-0 grid-cols-2 gap-2.5 border-t border-border/70 bg-muted/40 px-5 py-3 sm:flex sm:flex-row sm:justify-end sm:gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-10 w-full touch-manipulation sm:h-8 sm:w-auto"
                disabled={mutation.isPending}
                onClick={() => handleOpenChange(false)}
              >
                取消
              </Button>
              <Button
                type="submit"
                className="h-10 w-full touch-manipulation sm:h-8 sm:w-auto"
                disabled={mutation.isPending}
              >
                {mutation.isPending ? '保存中…' : editing ? '保存' : '新建'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {/* 快捷新建子弹窗挂在域名表单之外：提交事件不会冒泡到外层表单；嵌套模式下
          一层约束使两者互斥且最多主 + 子两层，子弹窗内不再提供更下一层入口。 */}
      <SiteFormDialog
        quickCreate
        open={open && subDialog?.kind === 'site'}
        onOpenChange={handleSiteDialogOpenChange}
        onCreated={handleSiteCreated}
        onCloseAutoFocus={(event) => handleSubDialogCloseAutoFocus('site', event)}
      />
      <AccountFormDialogCore
        nested
        quickCreate
        open={open && subDialog?.kind === 'account'}
        onOpenChange={handleAccountDialogOpenChange}
        fixedSite={accountFixedSite}
        onCreated={handleAccountCreated}
        onCloseAutoFocus={(event) => handleSubDialogCloseAutoFocus('account', event)}
      />
    </>
  )
}
