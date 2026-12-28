import { describe, expect, it } from 'vitest'
import { parseTimeZoneSetting } from '@loom/contracts/time-zone'
import { deriveSystemTimeZoneView } from '../system-time-zone-view'

describe('deriveSystemTimeZoneView', () => {
  it('shows loading without any preview or save capability', () => {
    const view = deriveSystemTimeZoneView({
      status: 'loading',
      timeZone: null,
      errorKind: null,
      draft: null,
    })
    expect(view).toMatchObject({
      mode: 'loading',
      pickerValue: null,
      previewZone: null,
      previewIsDraft: false,
      canSave: false,
    })
  })

  it('presents a valid saved IANA zone as selected and previews it as the effective value', () => {
    const savedName = parseTimeZoneSetting('Asia/Shanghai')?.name
    expect(savedName).toBeDefined()
    const view = deriveSystemTimeZoneView({
      status: 'ready',
      timeZone: { kind: 'iana', name: savedName ?? 'Asia/Shanghai' },
      errorKind: null,
      draft: null,
    })
    expect(view.mode).toBe('form')
    expect(view.pickerValue).toBe(savedName)
    expect(view.previewIsDraft).toBe(false)
    expect(view.previewZone).toEqual({ kind: 'iana', name: savedName })
    expect(view.canSave).toBe(false)
    expect(view.hasLegacyOffset).toBe(false)
  })

  it('shows draft selection as a preview without changing the saved effective zone', () => {
    const saved = { kind: 'iana' as const, name: 'Asia/Shanghai' }
    const view = deriveSystemTimeZoneView({
      status: 'ready',
      timeZone: saved,
      errorKind: null,
      draft: 'Asia/Tokyo',
    })
    expect(view.pickerValue).toBe('Asia/Tokyo')
    expect(view.previewIsDraft).toBe(true)
    expect(view.previewZone).toEqual({ kind: 'iana', name: 'Asia/Tokyo' })
    expect(view.canSave).toBe(true)
    expect(view.savedZoneName).toBe('Asia/Shanghai')
  })

  it('displays a legacy fixed offset, including zero, without preselecting any region', () => {
    for (const offsetMinutes of [0, 480, -300]) {
      const view = deriveSystemTimeZoneView({
        status: 'ready',
        timeZone: { kind: 'fixed-offset', offsetMinutes },
        errorKind: null,
        draft: null,
      })
      expect(view.mode).toBe('form')
      expect(view.hasLegacyOffset).toBe(true)
      expect(view.legacyOffsetMinutes).toBe(offsetMinutes)
      expect(view.pickerValue).toBeNull()
      expect(view.previewZone).toEqual({ kind: 'fixed-offset', offsetMinutes })
      expect(view.previewIsDraft).toBe(false)
      expect(view.canSave).toBe(false)
      expect(view.placeholder).toContain('地区')
    }

    const repairView = deriveSystemTimeZoneView({
      status: 'ready',
      timeZone: { kind: 'fixed-offset', offsetMinutes: 0 },
      errorKind: null,
      draft: 'UTC',
    })
    expect(repairView.pickerValue).toBe('UTC')
    expect(repairView.previewZone).toEqual({ kind: 'iana', name: 'UTC' })
    expect(repairView.previewIsDraft).toBe(true)
    expect(repairView.canSave).toBe(true)
    // 旧固定偏移仍作为已保存值保留，未保存前不改变生效值。
    expect(repairView.legacyOffsetMinutes).toBe(0)
  })

  it('does not pretend an unsupported saved zone is another region', () => {
    const view = deriveSystemTimeZoneView({
      status: 'ready',
      timeZone: { kind: 'iana', name: 'Mars/Olympus' },
      errorKind: null,
      draft: null,
    })
    expect(view.mode).toBe('form')
    expect(view.unsupportedSavedZone).toBe(true)
    expect(view.savedZoneName).toBe('Mars/Olympus')
    expect(view.pickerValue).toBeNull()
    expect(view.previewZone).toBeNull()
    expect(view.previewIsDraft).toBe(false)
    expect(view.canSave).toBe(false)

    const repaired = deriveSystemTimeZoneView({
      status: 'ready',
      timeZone: { kind: 'iana', name: 'Mars/Olympus' },
      errorKind: null,
      draft: 'Asia/Tokyo',
    })
    expect(repaired.pickerValue).toBe('Asia/Tokyo')
    expect(repaired.previewZone).toEqual({ kind: 'iana', name: 'Asia/Tokyo' })
    expect(repaired.previewIsDraft).toBe(true)
    expect(repaired.canSave).toBe(true)
  })

  it('repairs a corrupted setting from no known value once an explicit selection is made', () => {
    const before = deriveSystemTimeZoneView({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      draft: null,
    })
    expect(before.mode).toBe('repair')
    expect(before.pickerValue).toBeNull()
    expect(before.previewZone).toBeNull()
    expect(before.canSave).toBe(false)

    const after = deriveSystemTimeZoneView({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      draft: 'UTC',
    })
    expect(after.mode).toBe('repair')
    expect(after.pickerValue).toBe('UTC')
    expect(after.previewZone).toEqual({ kind: 'iana', name: 'UTC' })
    expect(after.previewIsDraft).toBe(true)
    expect(after.canSave).toBe(true)
  })

  it('shows unavailable for temporary failures and never falls back to UTC or browser', () => {
    for (const errorKind of ['unavailable', 'network', 'unknown', 'unauthorized'] as const) {
      const view = deriveSystemTimeZoneView({
        status: 'error',
        timeZone: null,
        errorKind,
        draft: null,
      })
      expect(view.mode).toBe('unavailable')
      expect(view.previewZone).toBeNull()
      expect(view.pickerValue).toBeNull()
      expect(view.canSave).toBe(false)
    }
  })

  it('treats ready with null time zone as unavailable rather than UTC', () => {
    const view = deriveSystemTimeZoneView({
      status: 'ready',
      timeZone: null,
      errorKind: null,
      draft: null,
    })
    expect(view.mode).toBe('unavailable')
    expect(view.previewZone).toBeNull()
  })
})
