import { useMemo, useState } from 'react'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { FilterableSelect } from '@/components/shared/FilterableSelect'
import { readBrowserTimeZone } from '@/lib/browser-time-zone'
import {
  buildSingleTimeZoneOption,
  buildTimeZoneCatalog,
  buildTimeZoneSelectOptions,
  effectiveTimeZoneKey,
  filterTimeZoneSelectOptions,
  type TimeZoneSelectOption,
} from './time-zone-options'

export interface TimeZonePickerProps {
  id?: string
  /** 当前选中的时区名（规范化 IANA 或 UTC）；未选中时为 null。 */
  value: string | null
  onValueChange: (value: string) => void
  /** 当前已配置的生效时区：合法的已配置 IANA 即使不在 supportedValuesOf 中也出现在选项里。 */
  configuredTimeZone?: EffectiveTimeZone | null
  /** 保存进行中：仅语义禁用，不把焦点甩到 body。 */
  disabled?: boolean
  placeholder: string
  ariaLabel?: string
  ariaDescribedBy?: string
  className?: string
  contentClassName?: string
}

/**
 * 可搜索的时区选择器：复用 FilterableSelect（Popover + Command）交互。
 * 首次打开时才构建完整目录与当前偏移，之后打开复用同一时刻桶的缓存；
 * 未打开时不批量创建 Intl 实例，已选值只构建单条显示选项。
 */
export function TimeZonePicker({
  id,
  value,
  onValueChange,
  configuredTimeZone = null,
  disabled = false,
  placeholder,
  ariaLabel = '系统时区',
  ariaDescribedBy,
  className,
  contentClassName,
}: TimeZonePickerProps) {
  const configuredKey = effectiveTimeZoneKey(configuredTimeZone)
  const [openReference, setOpenReference] = useState<number | null>(null)

  const catalog = useMemo(() => {
    if (openReference === null) return null
    return buildTimeZoneCatalog({
      browserTimeZone: readBrowserTimeZone(),
      configuredTimeZone,
      nowMs: openReference,
    })
    // configuredKey 唯一表达已配置时区的值变化；openReference 变化时刷新当前偏移。
  }, [openReference, configuredKey])

  const options = useMemo<TimeZoneSelectOption[]>(() => {
    if (openReference !== null && catalog !== null) {
      const built = buildTimeZoneSelectOptions(catalog, openReference)
      if (value === null || built.some((option) => option.value === value)) return built
      const selected = buildSingleTimeZoneOption(value, openReference)
      return selected ? [selected, ...built] : built
    }
    if (value === null) return []
    const single = buildSingleTimeZoneOption(value, Date.now())
    return single ? [single] : []
  }, [catalog, openReference, value])

  const handleOpenChange = (open: boolean) => {
    if (open) setOpenReference(Date.now())
  }

  return (
    <FilterableSelect
      id={id}
      options={options}
      value={value}
      onValueChange={onValueChange}
      filterOptions={filterTimeZoneSelectOptions}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      ariaDescribedBy={ariaDescribedBy}
      emptyLabel="没有匹配的时区，请尝试输入地区名、城市或 UTC 偏移"
      ariaDisabled={disabled}
      onOpenChange={handleOpenChange}
      className={className}
      contentClassName={contentClassName}
    />
  )
}
