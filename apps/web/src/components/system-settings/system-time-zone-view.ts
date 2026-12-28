import {
  parseTimeZoneSetting,
  type EffectiveTimeZone,
  type TimeZoneSetting,
} from '@loom/contracts/time-zone'
import type { SystemSettingsErrorKind } from './system-settings-errors'
import { effectiveTimeZoneKey } from './time-zone-options'

export type SystemSettingsLoadStatus = 'loading' | 'ready' | 'error'

export interface SystemTimeZoneViewInput {
  status: SystemSettingsLoadStatus
  timeZone: EffectiveTimeZone | null
  errorKind: SystemSettingsErrorKind | null
  /** 用户当前选择但尚未保存的时区名；null 表示没有草稿。 */
  draft: string | null
}

export interface SystemTimeZoneView {
  readonly mode: 'loading' | 'unavailable' | 'repair' | 'form'
  /** 选择器当前选中的选项值；旧固定偏移、无法识别的已保存值与损坏状态在未选草稿前为 null。 */
  readonly pickerValue: string | null
  readonly placeholder: string
  readonly hasLegacyOffset: boolean
  readonly legacyOffsetMinutes: number | null
  readonly unsupportedSavedZone: boolean
  readonly savedZoneName: string | null
  readonly previewZone: EffectiveTimeZone | null
  readonly previewIsDraft: boolean
  readonly previewKey: string
  readonly canSave: boolean
}

/**
 * 派生系统时区设置区的展示状态：
 * - 旧版固定偏移（含 0）只按固定偏移展示并提示选择地区，绝不预选或静默映射为地区；
 * - 浏览器无法识别的已保存 IANA 名称不伪装成其他时区，要求用户重新选择修复；
 * - 损坏错误时从没有已知值开始，选择合法时区并保存即可修复；
 * - 草稿只用于预览，保存前不改变生效值。
 */
export function deriveSystemTimeZoneView(input: SystemTimeZoneViewInput): SystemTimeZoneView {
  const draftSetting: TimeZoneSetting | null =
    input.draft === null ? null : parseTimeZoneSetting(input.draft)

  const base = {
    pickerValue: draftSetting?.name ?? null,
    placeholder: '请选择时区',
    hasLegacyOffset: false,
    legacyOffsetMinutes: null,
    unsupportedSavedZone: false,
    savedZoneName: null,
    previewZone: draftSetting,
    previewIsDraft: draftSetting !== null,
    previewKey: draftSetting ? effectiveTimeZoneKey(draftSetting) : 'none',
    canSave: draftSetting !== null,
  }

  if (input.status === 'loading') {
    return {
      ...base,
      mode: 'loading',
      pickerValue: null,
      previewZone: null,
      previewIsDraft: false,
      previewKey: 'loading',
      canSave: false,
    }
  }

  if (input.status === 'error') {
    if (input.errorKind === 'corrupted') {
      return {
        ...base,
        mode: 'repair',
        savedZoneName: null,
      }
    }
    return {
      ...base,
      mode: 'unavailable',
      pickerValue: null,
      previewZone: null,
      previewIsDraft: false,
      previewKey: 'unavailable',
      canSave: false,
    }
  }

  const saved = input.timeZone
  if (saved === null) {
    return {
      ...base,
      mode: 'unavailable',
      pickerValue: null,
      previewZone: null,
      previewIsDraft: false,
      previewKey: 'unavailable',
      canSave: false,
    }
  }

  if (saved.kind === 'fixed-offset') {
    return {
      ...base,
      mode: 'form',
      hasLegacyOffset: true,
      legacyOffsetMinutes: saved.offsetMinutes,
      savedZoneName: null,
      placeholder: '请选择地区时区',
      previewZone: draftSetting ?? saved,
      previewIsDraft: draftSetting !== null,
      previewKey: draftSetting ? effectiveTimeZoneKey(draftSetting) : effectiveTimeZoneKey(saved),
      canSave: draftSetting !== null,
    }
  }

  const savedParsed = parseTimeZoneSetting(saved.name)
  if (savedParsed === null) {
    return {
      ...base,
      mode: 'form',
      pickerValue: draftSetting?.name ?? null,
      placeholder: '请选择有效时区',
      unsupportedSavedZone: true,
      savedZoneName: saved.name,
      previewZone: draftSetting,
      previewIsDraft: draftSetting !== null,
      previewKey: draftSetting ? effectiveTimeZoneKey(draftSetting) : 'unsupported',
      canSave: draftSetting !== null,
    }
  }

  return {
    ...base,
    mode: 'form',
    pickerValue: draftSetting?.name ?? savedParsed.name,
    savedZoneName: savedParsed.name,
    previewZone: draftSetting ?? savedParsed,
    previewIsDraft: draftSetting !== null,
    previewKey: draftSetting
      ? effectiveTimeZoneKey(draftSetting)
      : effectiveTimeZoneKey(savedParsed),
    canSave: draftSetting !== null,
  }
}
