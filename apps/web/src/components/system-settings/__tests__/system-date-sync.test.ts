import { describe, expect, it, vi } from 'vitest'
import {
  createSystemDateSync,
  MAX_SYSTEM_DATE_RECALIBRATIONS,
  type SystemDateSyncInput,
} from '../system-date-sync'

const aligned: SystemDateSyncInput = {
  systemBlocked: false,
  localDate: '2026-12-25',
  snapshot: '2026-12-25',
  snapshotTimeZoneKey: 'iana:Asia/Shanghai',
  timeZoneKey: 'iana:Asia/Shanghai',
  systemStale: false,
}

function actions() {
  return { retrySystemDate: vi.fn(), refetchList: vi.fn() }
}

describe('createSystemDateSync', () => {
  it('recalibrates when the snapshot time zone differs even if local dates match, bounded per date', () => {
    const controller = createSystemDateSync({ refetchOnTimeZoneChange: false })
    const calls = actions()
    const zoneMismatch = { ...aligned, snapshotTimeZoneKey: 'iana:America/New_York' }

    expect(controller.sync(zoneMismatch, calls)).toEqual({
      recalibrated: true,
      refreshedForSystem: false,
    })
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)

    controller.sync(zoneMismatch, calls)
    controller.sync(zoneMismatch, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)

    controller.sync({ ...zoneMismatch, snapshotTimeZoneKey: 'fixed:0' }, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS)
    expect(calls.refetchList).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS)
    controller.sync({ ...zoneMismatch, snapshotTimeZoneKey: 'fixed:60' }, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS)

    // 对齐后清零，新的不一致可再校准。
    expect(controller.sync(aligned, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: false,
    })
    expect(controller.sync(zoneMismatch, calls).recalibrated).toBe(true)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS + 1)
  })

  it('recalibrates date mismatches as before and resets when dates align', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    const mismatch = { ...aligned, localDate: '2026-12-26', snapshotTimeZoneKey: undefined }
    expect(controller.sync(mismatch, calls).recalibrated).toBe(true)
    controller.sync(mismatch, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    controller.sync({ ...mismatch, snapshot: '2026-12-26' }, calls)
    expect(controller.sync(mismatch, calls).recalibrated).toBe(true)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
  })

  it('does not recalibrate while blocked or when date/snapshot is unavailable', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    for (const input of [
      { ...aligned, systemBlocked: true, snapshotTimeZoneKey: 'iana:UTC' },
      { ...aligned, localDate: null, snapshotTimeZoneKey: 'iana:UTC' },
      { ...aligned, snapshot: null, snapshotTimeZoneKey: 'iana:UTC' },
    ]) {
      expect(controller.sync(input, calls)).toEqual({
        recalibrated: false,
        refreshedForSystem: false,
      })
    }
    expect(calls.retrySystemDate).not.toHaveBeenCalled()
    expect(calls.refetchList).not.toHaveBeenCalled()
  })

  it('can skip explicit refetch on same-date time zone changes while still refetching on stale recovery', () => {
    const controller = createSystemDateSync({ refetchOnTimeZoneChange: false })
    const calls = actions()
    controller.sync(aligned, calls)

    // 切区时新查询键尚无数据，快照为空；不额外重取列表。
    const switchedLoading = {
      ...aligned,
      timeZoneKey: 'iana:UTC',
      snapshot: null,
      snapshotTimeZoneKey: null,
    }
    expect(controller.sync(switchedLoading, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: false,
    })
    expect(calls.refetchList).not.toHaveBeenCalled()

    const alignedUtc = {
      ...aligned,
      timeZoneKey: 'iana:UTC',
      snapshotTimeZoneKey: 'iana:UTC',
    }
    controller.sync(alignedUtc, calls)
    controller.sync({ ...alignedUtc, systemStale: true }, calls)
    expect(controller.sync({ ...alignedUtc, systemStale: false }, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: true,
    })
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
    expect(calls.retrySystemDate).not.toHaveBeenCalled()
  })

  it('keeps refetching on same-date time zone changes when enabled by default', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    controller.sync(aligned, calls)
    expect(
      controller.sync({ ...aligned, timeZoneKey: 'iana:UTC', snapshotTimeZoneKey: null }, calls),
    ).toEqual({
      recalibrated: false,
      refreshedForSystem: true,
    })
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
  })
})
