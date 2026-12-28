import type { ReactNode } from 'react'
import { History } from 'lucide-react'
import type { OperationLogDetailDto, OperationLogSummaryDto } from '@loom/contracts/operation-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import {
  DETAIL_SHEET_HEADER_CLASS,
  DetailChipList,
  DetailEmptyValue,
  DetailRow,
  DetailSheet,
  useLastNonNull,
} from '@/components/shared/DetailSheet'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { OperationLogDetailSkeleton } from './OperationLogDetailSkeleton'
import { OperationLogTargetSectionRow } from './OperationLogDetailTargets'
import { OperationLogIp } from './OperationLogIp'
import { OperationLogObjectValue } from './OperationLogObjectValue'
import { OperationLogResultBadge } from './OperationLogResultBadge'
import {
  formatOperationLogBrowser,
  formatOperationLogDeviceType,
  formatOperationLogOperatingSystem,
  OPERATION_LOG_MODULE_LABELS,
  operationLogActionLabel,
  operationLogObjectInfo,
  operationLogReasonLabel,
  operationLogTargetSection,
  operationLogToggleDirectionLabel,
  summarizeOperationLogChangedFields,
} from './operation-log-labels'
import { isOperationLogUnavailableError, selectOperationLogDetail } from './operation-log-query'
import { describeOperationLogTime, formatOperationLogTime } from './operation-log-time'
import { useOperationLogDetail } from './use-operation-log-detail'

export interface OperationLogDetailSheetProps {
  /** 当前正在查看的操作日志摘要；null 表示抽屉关闭。 */
  log: OperationLogSummaryDto | null
  /** 统一展示时间所用的系统生效时区；null 时不回退宿主时区。 */
  timeZone: EffectiveTimeZone | null
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}

function OperationLogUnavailable() {
  return (
    <div
      role="alert"
      className="flex min-h-36 flex-col items-center justify-center px-4 py-10 text-center"
    >
      <History aria-hidden="true" className="size-8 text-muted-foreground/50" />
      <p className="mt-3 text-sm font-medium text-foreground">操作记录不存在或已过期</p>
      <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
        该操作记录可能已超过 30 天保留期，无法再查看。
      </p>
    </div>
  )
}

function OperationLogDetailRows({
  detail,
  timeZone,
}: {
  detail: OperationLogDetailDto
  timeZone: EffectiveTimeZone | null
}) {
  const time = describeOperationLogTime(detail.occurred_at, timeZone)
  const changed = summarizeOperationLogChangedFields(detail)
  const targetSection = operationLogTargetSection(detail)
  const reasonLabel = operationLogReasonLabel(detail.reason_code)
  const deviceTypeLabel = formatOperationLogDeviceType(detail.device_type)
  const browserText = formatOperationLogBrowser(detail.browser, detail.browser_version)
  const osText = formatOperationLogOperatingSystem(detail.os, detail.os_version)

  return (
    <dl className="divide-y divide-border/50">
      <DetailRow label="操作时间" layout="stacked">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground tabular-nums">{time.local}</span>
          <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
            <span>时区 {time.timezone}</span>
            {time.utc !== null && <span>UTC {time.utc}</span>}
          </span>
        </div>
      </DetailRow>

      <DetailRow label="所属模块">{OPERATION_LOG_MODULE_LABELS[detail.module]}</DetailRow>

      <DetailRow label="操作类型">{operationLogActionLabel(detail)}</DetailRow>

      <DetailRow label="结果">
        <OperationLogResultBadge result={detail.result} />
      </DetailRow>

      {reasonLabel !== null && (
        <DetailRow label="原因">
          <span className="wrap-anywhere">{reasonLabel}</span>
        </DetailRow>
      )}

      <DetailRow label="操作对象" layout="stacked">
        <OperationLogObjectValue info={operationLogObjectInfo(detail)} />
      </DetailRow>

      {changed !== null && (
        <DetailRow label="变更字段">
          {changed.kind === 'toggle' ? (
            <span className="wrap-anywhere">
              {operationLogToggleDirectionLabel(changed.direction)}
            </span>
          ) : (
            <DetailChipList
              items={changed.labels.map((label) => ({ key: label, label }))}
              ariaLabel="变更字段"
            />
          )}
        </DetailRow>
      )}

      {targetSection !== null && (
        <OperationLogTargetSectionRow
          key={`${detail.id}-${targetSection.kind}`}
          section={targetSection}
        />
      )}

      <DetailRow label="设备类型">
        {deviceTypeLabel !== null ? <span>{deviceTypeLabel}</span> : <DetailEmptyValue />}
      </DetailRow>

      <DetailRow label="浏览器">
        {browserText !== null ? (
          <span className="wrap-anywhere">{browserText}</span>
        ) : (
          <DetailEmptyValue />
        )}
      </DetailRow>

      <DetailRow label="操作系统">
        {osText !== null ? <span className="wrap-anywhere">{osText}</span> : <DetailEmptyValue />}
      </DetailRow>

      <DetailRow label="IP地址">
        {detail.client_ip !== null ? (
          <OperationLogIp ip={detail.client_ip} className="justify-end" />
        ) : (
          <DetailEmptyValue />
        )}
      </DetailRow>
    </dl>
  )
}

function OperationLogDetailSheetContent({
  summary,
  timeZone,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  summary: OperationLogSummaryDto
  timeZone: EffectiveTimeZone | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const detailQuery = useOperationLogDetail(summary.id, open)
  const detailRetry = useQueryRetry(detailQuery, summary.id)
  const detail = detailQuery.isError
    ? undefined
    : selectOperationLogDetail(summary.id, detailQuery.data)
  const unavailable = detailQuery.isError && isOperationLogUnavailableError(detailQuery.error)

  let body: ReactNode
  if (unavailable) {
    body = <OperationLogUnavailable />
  } else if (detailQuery.isError) {
    body = detailRetry.showError ? (
      <QueryErrorState
        title="操作详情加载失败。"
        description="请检查网络后重试。"
        onRetry={detailRetry.retry}
        retrying={detailRetry.retrying}
        className="min-h-36 py-6"
      />
    ) : (
      <OperationLogDetailSkeleton />
    )
  } else if (detail !== undefined) {
    body = <OperationLogDetailRows detail={detail} timeZone={timeZone} />
  } else {
    body = <OperationLogDetailSkeleton />
  }

  return (
    <DetailSheet
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      showNotes={false}
      body={body}
      header={
        <SheetHeader className={DETAIL_SHEET_HEADER_CLASS}>
          <SheetTitle className="min-w-0 break-all text-base font-semibold">
            {operationLogActionLabel(summary)}
          </SheetTitle>
          <SheetDescription className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
            <OperationLogResultBadge result={summary.result} />
            <time dateTime={summary.occurred_at} className="tabular-nums">
              {formatOperationLogTime(summary.occurred_at, timeZone)}
            </time>
          </SheetDescription>
        </SheetHeader>
      }
    />
  )
}

/**
 * 操作日志详情抽屉：先展示摘要头部，打开时按编号按需请求详情接口，
 * 加载中/过期 404/网络失败分别处理；没有编辑、删除、备注区，不显示原始字段或异常。
 * 关闭时保留最后一次摘要供退出动画使用；切换编号时旧摘要数据不会被采用。
 */
export function OperationLogDetailSheet({
  log,
  timeZone,
  onOpenChange,
  onCloseAutoFocus,
}: OperationLogDetailSheetProps) {
  const shownLog = useLastNonNull(log)
  if (shownLog === null) {
    return (
      <DetailSheet
        open={false}
        onOpenChange={onOpenChange}
        onCloseAutoFocus={onCloseAutoFocus}
        showNotes={false}
      />
    )
  }
  return (
    <OperationLogDetailSheetContent
      summary={shownLog}
      timeZone={timeZone}
      open={log !== null}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
