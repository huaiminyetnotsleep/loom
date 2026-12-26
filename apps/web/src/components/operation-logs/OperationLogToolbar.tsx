import { useRef } from 'react'
import type { RefObject } from 'react'
import type {
  OperationLogAction,
  OperationLogModule,
  OperationLogRange,
} from '@loom/contracts/operation-logs'
import { FilterableSelect } from '@/components/shared/FilterableSelect'
import { ListFilterPopover } from '@/components/shared/ListFilterPopover'
import { ListToolbar, ListToolbarField } from '@/components/shared/ListToolbar'
import type { ActiveFilterChip } from '@/components/shared/ListFilterChips'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  OPERATION_LOGS_DEFAULT_RANGE,
  OPERATION_LOG_RANGE_OPTIONS,
  OPERATION_LOG_RESULT_OPTIONS,
  OPERATION_LOG_SEARCH_MAX_LENGTH,
} from './operation-log-list-query'
import type { OperationLogResultFilter } from './operation-log-list-query'
import {
  OPERATION_LOG_MODULE_LABELS,
  operationLogActionOptions,
  operationLogActionTypeLabel,
  operationLogModuleOptions,
  operationLogResultLabel,
} from './operation-log-labels'

export interface OperationLogToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  onSearchCompositionChange: (composing: boolean) => void
  range: OperationLogRange
  onRangeChange: (range: OperationLogRange) => void
  result: OperationLogResultFilter
  onResultChange: (result: OperationLogResultFilter) => void
  module: OperationLogModule | null
  onModuleChange: (module: OperationLogModule | null) => void
  action: OperationLogAction | null
  onActionChange: (action: OperationLogAction | null) => void
  /** 清空搜索并恢复全部筛选默认值（最近 7 天、全部结果、全部模块与操作类型）。 */
  onResetFilters: () => void
  /** 常驻筛选按钮的 ref；页面详情抽屉关闭回焦与重置后定位用。 */
  filterTriggerRef?: RefObject<HTMLButtonElement | null>
}

/**
 * 操作日志工具栏：结果分段（含「部分完成」）、253 字符搜索、时间范围直选、
 * 模块/操作类型筛选浮层与已生效条件 Chips；所有生效条件都可逐项移除，
 * 浮层重置与「清除筛选」统一回到默认最近 7 天。只读列表，没有新建/导出/多选。
 */
export function OperationLogToolbar({
  searchInput,
  onSearchChange,
  onSearchCompositionChange,
  range,
  onRangeChange,
  result,
  onResultChange,
  module,
  onModuleChange,
  action,
  onActionChange,
  onResetFilters,
  filterTriggerRef,
}: OperationLogToolbarProps) {
  const fallbackFilterTriggerRef = useRef<HTMLButtonElement | null>(null)
  const filterButtonRef = filterTriggerRef ?? fallbackFilterTriggerRef

  const selectedRangeLabel =
    OPERATION_LOG_RANGE_OPTIONS.find((option) => option.value === range)?.label ?? '最近 7 天'
  const moduleOptions = operationLogModuleOptions()
  const actionOptions = operationLogActionOptions(module)
  const moduleSelectOptions = [{ value: 'all', label: '全部模块' }, ...moduleOptions]
  const actionSelectOptions = [{ value: 'all', label: '全部操作类型' }, ...actionOptions]

  const chips: ActiveFilterChip[] = []
  if (range !== OPERATION_LOGS_DEFAULT_RANGE) {
    chips.push({
      key: 'range',
      label: '时间范围',
      value: selectedRangeLabel,
      onRemove: () => onRangeChange(OPERATION_LOGS_DEFAULT_RANGE),
    })
  }
  if (result !== 'all') {
    chips.push({
      key: 'result',
      label: '结果',
      value: operationLogResultLabel(result),
      onRemove: () => onResultChange('all'),
    })
  }
  if (module !== null) {
    chips.push({
      key: 'module',
      label: '模块',
      value: OPERATION_LOG_MODULE_LABELS[module],
      onRemove: () => onModuleChange(null),
    })
  }
  if (action !== null) {
    chips.push({
      key: 'action',
      label: '操作类型',
      value: operationLogActionTypeLabel(module, action),
      onRemove: () => onActionChange(null),
    })
  }

  return (
    <ListToolbar
      statusOptions={OPERATION_LOG_RESULT_OPTIONS}
      statusValue={result}
      onStatusChange={onResultChange}
      statusAriaLabel="结果筛选"
      searchId="operation-log-search"
      searchLabel="搜索域名或站点名称"
      searchPlaceholder="搜索域名或站点名称"
      searchMaxLength={OPERATION_LOG_SEARCH_MAX_LENGTH}
      searchValue={searchInput}
      onSearchChange={onSearchChange}
      onSearchCompositionChange={onSearchCompositionChange}
      searchOwnRowOnNarrow
      chips={chips}
      onClearAll={onResetFilters}
      filterButtonRef={filterButtonRef}
    >
      <Select
        value={range}
        onValueChange={(value) => {
          const option = OPERATION_LOG_RANGE_OPTIONS.find((item) => item.value === value)
          if (option) onRangeChange(option.value)
        }}
      >
        <SelectTrigger
          aria-label="时间范围"
          className="h-9 w-32 shrink-0 touch-manipulation sm:h-8"
        >
          <SelectValue>{selectedRangeLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {OPERATION_LOG_RANGE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <ListFilterPopover
        title="筛选"
        activeCount={chips.length}
        onReset={onResetFilters}
        triggerRef={filterButtonRef}
      >
        <ListToolbarField label="模块">
          <FilterableSelect
            options={moduleSelectOptions}
            value={module ?? 'all'}
            onValueChange={(value) => {
              if (value === 'all') {
                onModuleChange(null)
                return
              }
              const next = moduleOptions.find((option) => option.value === value)?.value
              if (next !== undefined) onModuleChange(next)
            }}
            placeholder="全部模块"
            ariaLabel="模块筛选"
            className="h-9 w-full min-w-0 touch-manipulation [&>span]:min-w-0 [&>span]:truncate sm:h-8"
            contentClassName="sm:max-w-80"
          />
        </ListToolbarField>

        <ListToolbarField label="操作类型">
          <FilterableSelect
            options={actionSelectOptions}
            value={action ?? 'all'}
            onValueChange={(value) => {
              if (value === 'all') {
                onActionChange(null)
                return
              }
              const next = actionOptions.find((option) => option.value === value)?.value
              if (next !== undefined) onActionChange(next)
            }}
            placeholder="全部操作类型"
            ariaLabel="操作类型筛选"
            className="h-9 w-full min-w-0 touch-manipulation [&>span]:min-w-0 [&>span]:truncate sm:h-8"
            contentClassName="sm:max-w-80"
          />
        </ListToolbarField>
      </ListFilterPopover>
    </ListToolbar>
  )
}
