import type { DomainAccountRef, DomainSiteRef } from '@loom/contracts/domains'
import type { DomainRow } from '@/api'
import { expiryCycleProgress, formatDomainDate, formatExpiryCountdown } from '@/lib/domain-expiry'
import { resolveDomainFee } from '@/lib/domain-amount'
import { cn } from '@/lib/utils'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import {
  DETAIL_SHEET_HEADER_CLASS,
  DetailChipList,
  DetailEmptyValue,
  DetailRow,
  DetailSheet,
  DetailSheetActions,
  useLastNonNull,
} from '@/components/shared/DetailSheet'
import { CopyButton } from '@/components/shared/CopyButton'
import { DOMAIN_STATUS_COLOR_CLASS, StatusBadge } from './StatusBadge'

export interface DomainDetailSheetProps {
  domain: DomainRow | null
  onOpenChange: (open: boolean) => void
  onEdit: (domain: DomainRow) => void
  onCreateFrom: (domain: DomainRow) => void
  onDelete: (domain: DomainRow) => void
  onCloseAutoFocus?: (event: Event) => void
}

function LinkValue({
  site,
  account,
}: {
  site: DomainSiteRef | null
  account: DomainAccountRef | null
}) {
  if (site === null && account === null) {
    return <DetailEmptyValue />
  }
  return (
    <div className="flex flex-col items-end gap-0.5">
      {site && <span className="break-all font-medium text-foreground">{site.name}</span>}
      {account && (
        <span className="break-all font-mono text-xs text-muted-foreground">
          {account.identifier}
        </span>
      )}
    </div>
  )
}

/** 域名详情抽屉：列表保持精简，完整日期、费用明细、关联账号、全部标签与备注在此查看。 */
export function DomainDetailSheet({
  domain,
  onOpenChange,
  onEdit,
  onCreateFrom,
  onDelete,
  onCloseAutoFocus,
}: DomainDetailSheetProps) {
  const shownDomain = useLastNonNull(domain)
  if (shownDomain === null) {
    return (
      <DetailSheet open={false} onOpenChange={onOpenChange} onCloseAutoFocus={onCloseAutoFocus} />
    )
  }
  const fee = resolveDomainFee(shownDomain)
  const cycleProgress = expiryCycleProgress(shownDomain.registered_on, shownDomain.expires_on)

  return (
    <DetailSheet
      open={domain !== null}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      notes={shownDomain.notes}
      header={
        <SheetHeader className={DETAIL_SHEET_HEADER_CLASS}>
          <div className="flex items-start gap-2">
            <SheetTitle className="min-w-0 break-all font-mono text-base font-semibold">
              {shownDomain.name}
            </SheetTitle>
            <CopyButton
              value={shownDomain.name}
              label={`复制域名 ${shownDomain.name}`}
              copiedMessage="已复制域名"
              className="text-muted-foreground hover:text-foreground"
            />
          </div>
          <SheetDescription className="flex items-center gap-2 pt-1">
            <StatusBadge status={shownDomain.status} />
            <span className="text-xs tabular-nums text-muted-foreground">
              {formatExpiryCountdown(shownDomain.expires_on)}
            </span>
          </SheetDescription>
        </SheetHeader>
      }
      footer={
        <DetailSheetActions
          onDelete={() => onDelete(shownDomain)}
          onCreateFrom={() => onCreateFrom(shownDomain)}
          onEdit={() => onEdit(shownDomain)}
        />
      }
    >
      <DetailRow label="到期日期">
        <time
          dateTime={shownDomain.expires_on}
          className="font-medium tabular-nums text-foreground"
        >
          {formatDomainDate(shownDomain.expires_on)}
        </time>
      </DetailRow>
      <DetailRow label="注册日期">
        {shownDomain.registered_on ? (
          <time dateTime={shownDomain.registered_on} className="tabular-nums text-foreground/85">
            {formatDomainDate(shownDomain.registered_on)}
          </time>
        ) : (
          <DetailEmptyValue />
        )}
      </DetailRow>
      {cycleProgress !== null && (
        <div className="py-2.5" aria-label={`当前周期已过去 ${cycleProgress}%`}>
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>当前周期进度</span>
            <span className="tabular-nums">{cycleProgress}%</span>
          </div>
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                DOMAIN_STATUS_COLOR_CLASS[shownDomain.status],
              )}
              style={{ width: `${cycleProgress}%` }}
            />
          </div>
        </div>
      )}
      <DetailRow label="费用">
        {fee === null || fee.kind === 'unset' ? (
          <DetailEmptyValue />
        ) : fee.kind === 'free' ? (
          <span className="text-status-ok">免费</span>
        ) : (
          <div className="flex flex-col items-end gap-0.5 tabular-nums">
            {fee.renewal !== null && (
              <span>
                <span className="mr-1.5 text-xs text-muted-foreground">续费</span>
                <span className="font-medium text-foreground">{fee.renewal}</span>
              </span>
            )}
            {fee.purchase !== null && (
              <span>
                <span className="mr-1.5 text-xs text-muted-foreground">购买</span>
                <span className="text-foreground/85">{fee.purchase}</span>
              </span>
            )}
          </div>
        )}
      </DetailRow>
      <DetailRow label="注册商">
        <LinkValue site={shownDomain.registrar_site} account={shownDomain.registrar_account} />
      </DetailRow>
      <DetailRow label="DNS">
        <LinkValue site={shownDomain.dns_site} account={shownDomain.dns_account} />
      </DetailRow>
      <DetailRow label="标签">
        <DetailChipList
          items={shownDomain.tags.map((tag) => ({ key: tag, label: tag }))}
          ariaLabel="标签"
        />
      </DetailRow>
    </DetailSheet>
  )
}
