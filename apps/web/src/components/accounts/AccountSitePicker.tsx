import type { Ref } from 'react'
import { Plus, X } from 'lucide-react'
import { ACCOUNT_SITES_MAX } from '@loom/contracts/accounts'
import type { SiteRow } from '@/api'
import { cn } from '@/lib/utils'
import { useSiteAllSites } from '@/components/sites/use-site-all'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import { FilterableSelect } from '@/components/shared/FilterableSelect'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'

/** 固定关联的站点：只在新开账号时由外部指定，始终选中且不可移除。 */
export interface AccountFixedSite {
  id: number
  /** 站点整表尚未加载或正在刷新时用于显示名称；整表就绪后以整表数据为准。 */
  name?: string
}

/** 当前账号表单会话里快捷新建成功的站点：创建响应的真实行与同步基线。 */
export interface AccountCreatedSite {
  site: SiteRow
  /**
   * 创建响应到达、旧整表请求已取消且创建后刷新尚未启动时，未筛选整表查询的成功
   * 写入次数（dataUpdateCount）基线；整表计数超过它才代表已有创建后的权威快照。
   */
  tableUpdateCountAtCreation: number
}

export interface AccountSitePickerProps {
  /** 已选站点的编号，保持选择的顺序。 */
  siteIds: number[]
  /** 固定站点（不可移除）；即使 siteIds 尚未包含也会显示为已选并计入上限。 */
  fixedSite?: AccountFixedSite | null
  /**
   * 当前账号表单会话里快捷新建成功的站点；整表快照尚未覆盖本次创建时用于补齐候选与名称兜底。
   * 整表已有同编号行时以整表行为准；创建后的权威整表刷新成功后不再把本地站点当作候选。
   */
  createdSites?: readonly AccountCreatedSite[]
  /** 所属弹窗是否打开；只在打开时请求整表站点。 */
  open: boolean
  /** 检查、确认或保存中：拦截增删、选择与新建，不用会丢焦点的原生 disabled。 */
  busy?: boolean
  /** 「新建站点」入口；未提供时不显示按钮（例如嵌套在站点表单里的账号弹窗）。 */
  onNewSite?: () => void
  /** 「新建站点」按钮的引用；嵌套的新建站点弹窗关闭后焦点回到这里。 */
  newSiteButtonRef?: Ref<HTMLButtonElement>
  /** 把一个站点追加到已选列表末尾。 */
  onAdd: (siteId: number) => void
  /** 从已选列表里移除一个站点。 */
  onRemove: (siteId: number) => void
}

/** 空白名称视为未提供，避免把空串当作兜底标签。 */
function nonBlankName(name: string | null | undefined): string | null {
  return name != null && name.trim().length > 0 ? name : null
}

/**
 * 账号表单的「所属站点」选择器：整表站点候选只在弹窗打开时请求，
 * 下拉只列还没选中且启用的站点；已选站点以可移除的小块展示（停用的标注「已停用」）。
 * 传入 fixedSite 时该站点始终选中、没有移除按钮，列表未就绪或刷新中也能用传入名称显示。
 * 下拉的受控值恒为 null：选中项只经回调上交，触发器每次选完都回到占位状态。
 */
export function AccountSitePicker({
  siteIds,
  fixedSite = null,
  createdSites,
  open,
  busy = false,
  onNewSite,
  newSiteButtonRef,
  onAdd,
  onRemove,
}: AccountSitePickerProps) {
  const sitesQuery = useSiteAllSites({ filters: {}, enabled: open })
  const sitesRetry = useQueryRetry(sitesQuery)
  const sites = sitesQuery.data?.sites ?? []
  const byId = new Map(sites.map((site) => [site.id, site]))
  const fixedSiteId = fixedSite?.id ?? null
  // 固定站点父组件通常已放进 siteIds；渲染层仍兜底加入，避免首帧或加载期间漏显示。
  const selectedIds =
    fixedSiteId != null && !siteIds.includes(fixedSiteId) ? [fixedSiteId, ...siteIds] : siteIds
  const selectedIdSet = new Set(selectedIds)

  // 快捷新建的站点按编号去重，保留创建响应里的完整行与同步基线。
  const createdById = new Map<number, AccountCreatedSite>()
  for (const entry of createdSites ?? []) createdById.set(entry.site.id, entry)
  // 整表行权威：同编号行已在整表里时只认整表行；只有整表尚未成功写入创建后的
  // 新快照（更新次数不超过创建基线：从未加载、刷新在途、失败或重试中）时才把
  // 创建响应补进候选。创建后的成功刷新会让计数超过基线，本地候选随即退出，
  // 避免重复或复活已停用、已删除站点。
  const tableUpdateCount = sitesQuery.dataUpdateCount ?? 0
  const pendingCreated = [...createdById.values()]
    .filter(
      ({ site, tableUpdateCountAtCreation }) =>
        !byId.has(site.id) && tableUpdateCount <= tableUpdateCountAtCreation,
    )
    .map(({ site }) => site)
  const knownSites = [...sites, ...pendingCreated]

  // 已选小块按选择顺序渲染；站点被并发删除时以「站点 #编号」兜底，仍可移除。
  // 固定站点与刚快捷新建的站点在整表尚未加载或正在刷新时优先用传入名称；
  // 请求就绪后以整表数据为准，不因缓存变陈旧切回传入名称。
  const fixedName = nonBlankName(fixedSite?.name)
  const selected = selectedIds.map((siteId) => {
    const site = byId.get(siteId) ?? null
    const fallbackName =
      nonBlankName(createdById.get(siteId)?.site.name) ??
      (siteId === fixedSiteId ? fixedName : null)
    const label =
      fallbackName != null && (sitesQuery.isFetching || site == null)
        ? fallbackName
        : (site?.name ?? `站点 #${siteId}`)
    return {
      siteId,
      site,
      label,
      locked: siteId === fixedSiteId,
    }
  })
  const addable = knownSites.filter((site) => site.is_active && !selectedIdSet.has(site.id))
  const atMax = selectedIds.length >= ACCOUNT_SITES_MAX
  const newSiteDisabled = busy || atMax
  const noSites = sitesQuery.isSuccess && knownSites.length === 0
  // 已选站点占满全部启用站点但还没到上限：下拉不能再选，占位说明原因而不是仍是「添加站点」。
  // 全部站点都停用或没选任何启用站点时不满足；到达上限时文案不变，原因由「最多 100 个站点」提示说明。
  const allActiveSelected = knownSites.some((site) => site.is_active) && addable.length === 0

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="account-form-sites">所属站点</Label>
        {onNewSite && (
          <Button
            ref={newSiteButtonRef}
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={newSiteDisabled || undefined}
            aria-describedby={atMax ? 'account-form-sites-max' : undefined}
            className={cn('h-7 px-2.5 text-xs', newSiteDisabled && 'opacity-50')}
            onClick={() => {
              if (newSiteDisabled) return
              onNewSite()
            }}
          >
            <Plus aria-hidden="true" />
            新建站点
          </Button>
        )}
      </div>
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring/50">
        {selected.map(({ siteId, site, label, locked }) => (
          <span
            key={siteId}
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground"
          >
            <span className="break-all">{label}</span>
            {site && !site.is_active && <span className="text-muted-foreground">已停用</span>}
            {!locked && (
              <button
                type="button"
                aria-disabled={busy || undefined}
                className={cn(
                  '-mr-0.5 rounded-sm p-0.5 text-muted-foreground hover:text-foreground',
                  busy && 'cursor-not-allowed opacity-50',
                )}
                aria-label={`移除站点 ${label}`}
                onClick={() => {
                  if (busy) return
                  onRemove(siteId)
                }}
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            )}
          </span>
        ))}
        <FilterableSelect
          ariaLabel="添加站点"
          ariaDescribedBy={atMax ? 'account-form-sites-max' : undefined}
          className="h-8 min-w-24 flex-1 border-0 px-1 shadow-none focus-visible:ring-0 sm:h-7"
          options={addable.map((site) => ({ value: String(site.id), label: site.name }))}
          value={null}
          onValueChange={(next) => {
            if (busy) return
            const siteId = Number(next)
            if (Number.isSafeInteger(siteId) && siteId > 0) onAdd(siteId)
          }}
          // 初次加载期间焦点在名称输入框上，允许用原生 disabled；加载中、没有站点、
          // 候选选完（addable 为空）、选满上限（atMax）或忙碌时整体禁用，避免打开空菜单。
          disabled={busy || atMax || addable.length === 0}
          placeholder={
            noSites ? '还没有站点' : allActiveSelected && !atMax ? '站点都已选中' : '添加站点'
          }
        />
      </div>
      {atMax && (
        <p id="account-form-sites-max" className="text-xs text-muted-foreground">
          最多 100 个站点
        </p>
      )}
      {sitesRetry.showError && (
        <QueryErrorState
          variant="compact"
          title="站点列表加载失败。"
          onRetry={sitesRetry.retry}
          retrying={sitesRetry.retrying}
        />
      )}
    </div>
  )
}
