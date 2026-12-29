import { useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { RefreshCw } from 'lucide-react'
import type { TaskLogRange, TaskLogTaskType, TaskLogTriggerSource } from '@loom/contracts/task-logs'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { FilterableSelect } from '@/components/shared/FilterableSelect'
import { ListFilterChips } from '@/components/shared/ListFilterChips'
import type { ActiveFilterChip } from '@/components/shared/ListFilterChips'
import { ListFilterPopover } from '@/components/shared/ListFilterPopover'
import { ListStatusTabs } from '@/components/shared/ListStatusTabs'
import { ListToolbarField } from '@/components/shared/ListToolbar'
import { cn } from '@/lib/utils'
import { TASK_TYPE_LABELS, TRIGGER_SOURCE_LABELS } from './task-log-labels'
import {
  TASK_LOG_RANGE_OPTIONS,
  TASK_LOG_RESULT_OPTIONS,
  TASK_LOG_TRIGGER_OPTIONS,
  TASK_LOG_TYPE_OPTIONS,
  TASK_LOGS_DEFAULT_RANGE,
} from './task-log-list-query'
import type { TaskLogResultFilter } from './task-log-list-query'

export interface TaskLogToolbarProps {
  range: TaskLogRange
  onRangeChange: (range: TaskLogRange) => void
  type: TaskLogTaskType | null
  onTypeChange: (type: TaskLogTaskType | null) => void
  trigger: TaskLogTriggerSource | null
  onTriggerChange: (trigger: TaskLogTriggerSource | null) => void
  result: TaskLogResultFilter
  onResultChange: (result: TaskLogResultFilter) => void
  /** 清空全部筛选条件并恢复默认最近 7 天。 */
  onResetFilters: () => void
  /** 重新请求当前列表并刷新已打开的详情；进行中时按钮仅语义禁用并忽略重复点击。 */
  onRefresh: () => void
  refreshing?: boolean
  /** 常驻筛选按钮的 ref；页面详情抽屉关闭回焦与重置后定位用。 */
  filterTriggerRef?: RefObject<HTMLButtonElement | null>
  /** 工具栏右侧的扩展操作（后续阶段放手动触发入口等），刷新按钮之后渲染。 */
  actions?: ReactNode
}

/**
 * 任务日志工具栏：执行结果分段（八项）、时间范围直选、任务类型/来源筛选浮层、
 * 已生效条件 Chips 与刷新按钮；不提供搜索、导出、多选或手动触发操作。
 * 所有生效条件都可逐项移除，浮层重置与「清除筛选」统一回到默认最近 7 天。
 */
export function TaskLogToolbar({
  range,
  onRangeChange,
  type,
  onTypeChange,
  trigger,
  onTriggerChange,
  result,
  onResultChange,
  onResetFilters,
  onRefresh,
  refreshing = false,
  filterTriggerRef,
  actions,
}: TaskLogToolbarProps) {
  const fallbackFilterTriggerRef = useRef<HTMLButtonElement | null>(null)
  const filterButtonRef = filterTriggerRef ?? fallbackFilterTriggerRef

  const selectedRangeLabel =
    TASK_LOG_RANGE_OPTIONS.find((option) => option.value === range)?.label ?? '最近 7 天'
  const typeSelectOptions = [{ value: 'all', label: '全部任务类型' }, ...TASK_LOG_TYPE_OPTIONS]
  const triggerSelectOptions = [{ value: 'all', label: '全部来源' }, ...TASK_LOG_TRIGGER_OPTIONS]

  const chips: ActiveFilterChip[] = []
  if (range !== TASK_LOGS_DEFAULT_RANGE) {
    chips.push({
      key: 'range',
      label: '时间范围',
      value: selectedRangeLabel,
      onRemove: () => onRangeChange(TASK_LOGS_DEFAULT_RANGE),
    })
  }
  if (type !== null) {
    chips.push({
      key: 'type',
      label: '任务类型',
      value: TASK_TYPE_LABELS[type],
      onRemove: () => onTypeChange(null),
    })
  }
  if (trigger !== null) {
    chips.push({
      key: 'trigger',
      label: '来源',
      value: TRIGGER_SOURCE_LABELS[trigger],
      onRemove: () => onTriggerChange(null),
    })
  }
  if (result !== 'all') {
    chips.push({
      key: 'result',
      label: '结果',
      value: TASK_LOG_RESULT_OPTIONS.find((option) => option.value === result)?.label ?? result,
      onRemove: () => onResultChange('all'),
    })
  }

  return (
    <div className="mb-4 flex flex-col gap-2.5">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="min-w-0 max-w-full sm:order-1">
          <ListStatusTabs
            options={TASK_LOG_RESULT_OPTIONS}
            value={result}
            onChange={onResultChange}
            ariaLabel="结果筛选"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:order-2 sm:ml-auto">
          <Select
            value={range}
            onValueChange={(value) => {
              const option = TASK_LOG_RANGE_OPTIONS.find((item) => item.value === value)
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
              {TASK_LOG_RANGE_OPTIONS.map((option) => (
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
            <ListToolbarField label="任务类型">
              <FilterableSelect
                options={typeSelectOptions}
                value={type ?? 'all'}
                onValueChange={(value) => {
                  if (value === 'all') {
                    onTypeChange(null)
                    return
                  }
                  const next = TASK_LOG_TYPE_OPTIONS.find((option) => option.value === value)?.value
                  if (next !== undefined) onTypeChange(next)
                }}
                placeholder="全部任务类型"
                ariaLabel="任务类型筛选"
                className="h-9 w-full min-w-0 touch-manipulation [&>span]:min-w-0 [&>span]:truncate sm:h-8"
                contentClassName="sm:max-w-80"
              />
            </ListToolbarField>

            <ListToolbarField label="来源">
              <FilterableSelect
                options={triggerSelectOptions}
                value={trigger ?? 'all'}
                onValueChange={(value) => {
                  if (value === 'all') {
                    onTriggerChange(null)
                    return
                  }
                  const next = TASK_LOG_TRIGGER_OPTIONS.find(
                    (option) => option.value === value,
                  )?.value
                  if (next !== undefined) onTriggerChange(next)
                }}
                placeholder="全部来源"
                ariaLabel="来源筛选"
                className="h-9 w-full min-w-0 touch-manipulation [&>span]:min-w-0 [&>span]:truncate sm:h-8"
                contentClassName="sm:max-w-80"
              />
            </ListToolbarField>
          </ListFilterPopover>

          <Button
            type="button"
            variant="outline"
            className="h-9 shrink-0 touch-manipulation gap-1.5 px-3 sm:h-8 sm:px-2.5"
            aria-label="刷新任务日志"
            aria-disabled={refreshing || undefined}
            aria-busy={refreshing || undefined}
            onClick={() => {
              if (!refreshing) onRefresh()
            }}
          >
            <RefreshCw
              aria-hidden="true"
              className={cn('size-3.5', refreshing && 'motion-safe:animate-spin')}
            />
            <span>刷新</span>
          </Button>

          {actions}
        </div>
      </div>

      <ListFilterChips
        chips={chips}
        onClearAll={onResetFilters}
        fallbackFocusRef={filterButtonRef}
      />
    </div>
  )
}
