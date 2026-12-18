import { X } from 'lucide-react'
import { ACCOUNT_SITES_MAX } from '@loom/contracts/accounts'
import { cn } from '@/lib/utils'
import { useSiteAllSites } from '@/components/sites/use-site-all'
import { ListQueryErrorRow } from '@/components/shared/ListQueryErrorRow'
import { FilterableSelect } from '@/components/shared/FilterableSelect'
import { Label } from '@/components/ui/label'

/** 固定关联的站点：只在新开账号时由外部指定，始终选中且不可移除。 */
export interface AccountFixedSite {
  id: number
  /** 站点整表尚未加载或正在刷新时用于显示名称；整表就绪后以整表数据为准。 */
  name?: string
}

export interface AccountSitePickerProps {
  /** 已选站点的编号，保持选择的顺序。 */
  siteIds: number[]
  /** 固定站点（不可移除）；即使 siteIds 尚未包含也会显示为已选并计入上限。 */
  fixedSite?: AccountFixedSite | null
  /** 所属弹窗是否打开；只在打开时请求整表站点。 */
  open: boolean
  /** 检查、确认或保存中：拦截增删与选择，不用会丢焦点的原生 disabled。 */
  busy?: boolean
  /** 把一个站点追加到已选列表末尾。 */
  onAdd: (siteId: number) => void
  /** 从已选列表里移除一个站点。 */
  onRemove: (siteId: number) => void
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
  open,
  busy = false,
  onAdd,
  onRemove,
}: AccountSitePickerProps) {
  const sitesQuery = useSiteAllSites({ filters: {}, enabled: open })
  const sites = sitesQuery.data?.sites ?? []
  const byId = new Map(sites.map((site) => [site.id, site]))
  const fixedSiteId = fixedSite?.id ?? null
  // 固定站点父组件通常已放进 siteIds；渲染层仍兜底加入，避免首帧或加载期间漏显示。
  const selectedIds =
    fixedSiteId != null && !siteIds.includes(fixedSiteId) ? [fixedSiteId, ...siteIds] : siteIds
  const selectedIdSet = new Set(selectedIds)

  // 已选小块按选择顺序渲染；站点被并发删除时以「站点 #编号」兜底，仍可移除。
  // 固定站点整表尚未加载或正在刷新时优先用传入名称；请求结束后以整表数据为准，
  // 不因缓存变陈旧切回传入名称。
  const fixedName = fixedSite?.name && fixedSite.name.trim().length > 0 ? fixedSite.name : null
  const selected = selectedIds.map((siteId) => {
    const site = byId.get(siteId) ?? null
    const label =
      siteId === fixedSiteId && fixedName != null && (sitesQuery.isFetching || site == null)
        ? fixedName
        : (site?.name ?? `站点 #${siteId}`)
    return {
      siteId,
      site,
      label,
      locked: siteId === fixedSiteId,
    }
  })
  const addable = sites.filter((site) => site.is_active && !selectedIdSet.has(site.id))
  const atMax = selectedIds.length >= ACCOUNT_SITES_MAX
  const noSites = sitesQuery.isSuccess && sites.length === 0
  // 已选站点占满全部启用站点但还没到上限：下拉不能再选，占位说明原因而不是仍是「添加站点」。
  // 全部站点都停用或没选任何启用站点时不满足；到达上限时文案不变，原因由「最多 100 个站点」提示说明。
  const allActiveSelected = sites.some((site) => site.is_active) && addable.length === 0

  return (
    <div className="space-y-1.5">
      <Label htmlFor="account-form-sites">所属站点</Label>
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
      {sitesQuery.isError && (
        <ListQueryErrorRow message="站点列表加载失败。" onRetry={() => void sitesQuery.refetch()} />
      )}
    </div>
  )
}
