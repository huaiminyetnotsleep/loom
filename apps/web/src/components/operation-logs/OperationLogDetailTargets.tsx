import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Pagination } from '@/components/shared/Pagination'
import { DetailRow } from '@/components/shared/DetailSheet'
import { cn } from '@/lib/utils'
import {
  describeOperationLogTarget,
  OPERATION_LOG_TARGET_PAGE_SIZE,
  paginateOperationLogTargets,
} from './operation-log-labels'
import type { OperationLogTargetSection } from './operation-log-labels'

export interface OperationLogTargetSectionRowProps {
  section: OperationLogTargetSection
}

/**
 * 详情里的目标快照区块：批量删除完整目标、站点账号名单增减、账号关联站点增减。
 * 保留服务端数组顺序；每页 50 项分段展示，上千项目标也能逐页查看不丢项。
 * targets 为 null 时只显示「明细不可用」，不依据当前业务数据猜测增减。
 */
export function OperationLogTargetSectionRow({ section }: OperationLogTargetSectionRowProps) {
  const [page, setPage] = useState(1)
  const targets = section.targets
  const paginated =
    targets === null
      ? null
      : paginateOperationLogTargets(targets, page, OPERATION_LOG_TARGET_PAGE_SIZE)

  return (
    <DetailRow label={section.title} layout="stacked">
      {section.note !== null && (
        <p className="mb-2 text-xs leading-relaxed text-muted-foreground">{section.note}</p>
      )}
      {targets === null || paginated === null ? (
        <p className="text-sm text-muted-foreground">明细不可用</p>
      ) : paginated.total === 0 ? (
        <p className="text-sm text-muted-foreground">暂无明细</p>
      ) : (
        <>
          {paginated.pageCount === 1 ? (
            <p className="mb-1.5 text-xs text-muted-foreground tabular-nums">
              共 {paginated.total} 项
            </p>
          ) : null}
          <ol className="space-y-1.5" aria-label={`${section.title}明细`}>
            {paginated.items.map((target, index) => {
              const entry = describeOperationLogTarget(target)
              return (
                <li
                  key={`${entry.key}-${index}`}
                  data-operation-log-target={entry.id}
                  data-target-change={entry.change ?? undefined}
                  className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md bg-muted/40 px-2.5 py-1.5 text-sm"
                >
                  {entry.changeLabel !== null && (
                    <Badge
                      variant="secondary"
                      className={cn(
                        'h-5 shrink-0 border-transparent px-1.5 text-[11px]',
                        entry.change === 'added'
                          ? 'bg-status-ok-soft text-status-ok'
                          : 'bg-status-danger-soft text-status-danger',
                      )}
                    >
                      {entry.changeLabel}
                    </Badge>
                  )}
                  {entry.name !== null ? (
                    <>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {entry.typeLabel}
                      </span>
                      <span className="min-w-0 wrap-anywhere text-foreground">{entry.name}</span>
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">
                        #{entry.id}
                      </span>
                    </>
                  ) : (
                    <span className="min-w-0 wrap-anywhere">
                      <span className="text-xs text-muted-foreground">{entry.typeLabel} </span>
                      <span className="font-mono text-xs">#{entry.id}</span>
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
          {paginated.pageCount > 1 && (
            <Pagination
              label={`${section.title}分页`}
              page={paginated.page}
              pageSize={paginated.pageSize}
              total={paginated.total}
              onPageChange={setPage}
              className="mt-2"
            />
          )}
        </>
      )}
    </DetailRow>
  )
}
