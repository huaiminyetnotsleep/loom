import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createSystemDateSync,
  MAX_SYSTEM_DATE_RECALIBRATIONS,
  SYSTEM_DATE_RECHECK_DELAY_MS,
  type SystemDateSyncActions,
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

function actions(): {
  retrySystemDate: ReturnType<typeof vi.fn>
  refetchList: ReturnType<typeof vi.fn>
  refetchListFresh: ReturnType<typeof vi.fn>
} {
  return { retrySystemDate: vi.fn(), refetchList: vi.fn(), refetchListFresh: vi.fn() }
}

const behind: SystemDateSyncInput = {
  ...aligned,
  localDate: '2026-12-26',
  snapshot: '2026-12-25',
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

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
      // 未提供 snapshotTimeZoneKey 的调用方在日期不一致时同样不校准。
      { ...behind, systemBlocked: true, snapshotTimeZoneKey: undefined },
      { ...behind, localDate: null, snapshotTimeZoneKey: undefined },
      { ...behind, snapshot: null, snapshotTimeZoneKey: undefined },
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
    const recovered = { ...alignedUtc, systemStale: false }
    expect(controller.sync(recovered, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: true,
    })
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
    expect(calls.retrySystemDate).not.toHaveBeenCalled()
    expect(controller.sync(recovered, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: false,
    })
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
  })

  it('refetches once when stale refresh recovers on the same date with snapshotTimeZoneKey omitted', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    const stale: SystemDateSyncInput = {
      systemBlocked: false,
      localDate: '2026-12-25',
      snapshot: '2026-12-25',
      timeZoneKey: 'iana:Asia/Shanghai',
      systemStale: true,
    }
    controller.sync(stale, calls)
    expect(calls.refetchList).not.toHaveBeenCalled()

    const recovered = { ...stale, systemStale: false }
    expect(controller.sync(recovered, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: true,
    })
    expect(calls.retrySystemDate).not.toHaveBeenCalled()
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
    controller.sync(recovered, calls)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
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

  it('refetches once on a same-date time zone change when snapshotTimeZoneKey is omitted', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    const dateOnlyAligned: SystemDateSyncInput = {
      systemBlocked: false,
      localDate: '2026-12-31',
      snapshot: '2026-12-31',
      timeZoneKey: 'iana:Asia/Shanghai',
      systemStale: false,
    }
    controller.sync(dateOnlyAligned, calls)
    expect(calls.refetchList).not.toHaveBeenCalled()

    const sameDateNewZone = { ...dateOnlyAligned, timeZoneKey: 'iana:UTC' }
    expect(controller.sync(sameDateNewZone, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: true,
    })
    expect(calls.retrySystemDate).not.toHaveBeenCalled()
    expect(calls.refetchList).toHaveBeenCalledTimes(1)

    controller.sync(sameDateNewZone, calls)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)

    // 时区变化同时改变客户端日期与快照（新查询键自动重取）时，不再额外重复请求。
    expect(
      controller.sync(
        { ...sameDateNewZone, localDate: '2027-01-01', snapshot: '2027-01-01' },
        calls,
      ),
    ).toEqual({ recalibrated: false, refreshedForSystem: false })
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
  })

  it('recalibrates date-only mismatches a bounded number of times and resets when aligned', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    const mismatch: SystemDateSyncInput = {
      systemBlocked: false,
      localDate: '2027-01-01',
      snapshot: '2026-12-31',
      timeZoneKey: 'iana:Asia/Shanghai',
      systemStale: false,
    }

    expect(controller.sync(mismatch, calls)).toEqual({
      recalibrated: true,
      refreshedForSystem: false,
    })
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)

    // 同一对日期的重复渲染不会无限重取。
    controller.sync(mismatch, calls)
    controller.sync(mismatch, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)

    // 另一个旧快照仍可再尝试一次，但总次数有上限。
    controller.sync({ ...mismatch, snapshot: '2026-12-30' }, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS)
    expect(calls.refetchList).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS)
    controller.sync({ ...mismatch, snapshot: '2026-12-29' }, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS)
    expect(calls.refetchList).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS)

    // 快照与客户端日期对齐后清零，后续新的不一致仍可进行新的一轮有界校准。
    controller.sync({ ...mismatch, snapshot: '2027-01-01' }, calls)
    expect(controller.sync(mismatch, calls).recalibrated).toBe(true)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS + 1)
    expect(calls.refetchList).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS + 1)
    controller.dispose()
  })

  it('gives each new client date its own bounded calibration budget', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    const mismatch: SystemDateSyncInput = {
      systemBlocked: false,
      localDate: '2027-01-01',
      snapshot: '2026-12-31',
      timeZoneKey: 'iana:Asia/Shanghai',
      systemStale: false,
    }
    controller.sync(mismatch, calls)
    controller.sync({ ...mismatch, snapshot: '2026-12-30' }, calls)
    controller.sync({ ...mismatch, snapshot: '2026-12-29' }, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS)

    const nextDay = { ...mismatch, localDate: '2027-01-02', snapshot: '2027-01-01' }
    expect(controller.sync(nextDay, calls).recalibrated).toBe(true)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(MAX_SYSTEM_DATE_RECALIBRATIONS + 1)
    controller.dispose()
  })

  it('does not double refetch when recalibration already refetched the list', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    controller.sync(aligned, calls)

    const next: SystemDateSyncInput = {
      ...aligned,
      localDate: '2026-12-26',
      snapshot: '2026-12-25',
      snapshotTimeZoneKey: undefined,
      timeZoneKey: 'iana:UTC',
      systemStale: true,
    }
    expect(controller.sync(next, calls)).toEqual({
      recalibrated: true,
      refreshedForSystem: false,
    })
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('rechecks after a bounded delay when the server date is behind and uses the fresh refetch', () => {
    const controller = createSystemDateSync()
    const calls = actions()

    expect(controller.sync(behind, calls)).toEqual({
      recalibrated: true,
      refreshedForSystem: false,
    })
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()

    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS - 1)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
    expect(calls.refetchListFresh).toHaveBeenCalledTimes(1)

    // 服务端仍返回旧日期：同一客户端日的上限已用完，不再重试或排新定时器。
    controller.sync(behind, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS * 10)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(calls.refetchListFresh).toHaveBeenCalledTimes(1)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('falls back to refetchList when refetchListFresh is not provided', () => {
    const controller = createSystemDateSync()
    const calls: SystemDateSyncActions = {
      retrySystemDate: vi.fn(),
      refetchList: vi.fn(),
    }

    controller.sync(behind, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(calls.refetchList).toHaveBeenCalledTimes(2)
    controller.dispose()
  })

  it('does not schedule delayed rechecks when the server is not behind', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    // 服务端快于客户端（快照日期晚于客户端日期）：只做立即校准，不排延迟复查。
    const ahead = { ...behind, localDate: '2026-12-24', snapshot: '2026-12-25' }
    controller.sync(ahead, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS * 4)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()

    // 仅时区不一致、日期相同（服务端并未落后）同样不排延迟复查。
    const zoneMismatch = { ...aligned, snapshotTimeZoneKey: 'iana:UTC' }
    controller.sync(zoneMismatch, calls)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS * 4)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('does not reset the timer or budget on same-key rerenders and uses the latest actions', () => {
    const controller = createSystemDateSync()
    const initial = actions()

    controller.sync(behind, initial)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)

    const latest = actions()
    expect(controller.sync(behind, latest)).toEqual({
      recalibrated: false,
      refreshedForSystem: false,
    })
    expect(controller.sync(behind, latest)).toEqual({
      recalibrated: false,
      refreshedForSystem: false,
    })
    expect(initial.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(latest.retrySystemDate).not.toHaveBeenCalled()

    // 仍按第一次排定的截止时间触发，不因同键重渲染顺延；触发时调用最新动作。
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2 - 1)
    expect(latest.refetchListFresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(latest.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(latest.refetchListFresh).toHaveBeenCalledTimes(1)
    expect(initial.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(initial.refetchListFresh).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('cancels a pending recheck when dates align and resets the per-date budget', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    controller.sync(behind, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)

    expect(controller.sync(aligned, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: false,
    })
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS * 4)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()

    // 对齐后预算清零：新的不一致组可重新立即校准并排延迟复查。
    const nextMismatch = { ...behind, snapshot: '2026-12-24' }
    expect(controller.sync(nextMismatch, calls).recalibrated).toBe(true)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(3)
    expect(calls.refetchListFresh).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('cancels on unavailable snapshot/range switch and re-arms the remaining delayed chance later', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    controller.sync(behind, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)

    // 例如切换范围/筛选进入新查询加载：快照暂不可用，旧定时器必须取消。
    const loading = { ...behind, snapshot: null, snapshotTimeZoneKey: null }
    expect(controller.sync(loading, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: false,
    })
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS * 2)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()

    // 同键旧快照回来：不重复立即校准，只重新排上剩余的延迟复查。
    expect(controller.sync(behind, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: false,
    })
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(calls.refetchListFresh).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('cancels old timers on time zone and client-date changes and budgets each date separately', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    controller.sync(behind, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)

    // 切区加载：新时区的新查询尚无快照，旧定时器应取消。
    const zoneLoading = {
      ...behind,
      timeZoneKey: 'iana:UTC',
      snapshot: null,
      snapshotTimeZoneKey: null,
    }
    controller.sync(zoneLoading, calls)
    // 同一客户端日内新时区上下文仍不一致：只能使用当天剩余的第 2 次立即校准，
    // 不再额外排延迟复查（每日上限 2 次），旧定时器也不会触发。
    expect(
      controller.sync(
        { ...zoneLoading, snapshot: '2026-12-25', snapshotTimeZoneKey: 'iana:UTC' },
        calls,
      ),
    ).toEqual({
      recalibrated: true,
      refreshedForSystem: false,
    })
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS * 2)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()

    // 客户端换到次日：新日期重新获得两次预算，同时取消旧日一切待办。
    const nextDay = { ...behind, localDate: '2026-12-27', snapshot: '2026-12-26' }
    controller.sync(nextDay, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)
    const nextDayCalls = actions()
    controller.sync(nextDay, nextDayCalls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)
    expect(nextDayCalls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(nextDayCalls.refetchListFresh).toHaveBeenCalledTimes(1)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(3)
    controller.dispose()
  })

  it('cancels on dispose, revives after StrictMode cleanup/remount and keeps the remaining budget', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    controller.sync(behind, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)

    controller.dispose()
    controller.dispose()
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS * 2)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()

    // StrictMode 清理后重新挂载：保留本客户端日的预算，不重复立即校准，只重排剩余复查。
    expect(controller.sync(behind, calls)).toEqual({
      recalibrated: false,
      refreshedForSystem: false,
    })
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchList).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS - 1)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(calls.refetchListFresh).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('cancels pending work when blocked and does not reset the per-date budget across transient blocks', () => {
    const controller = createSystemDateSync()
    const calls = actions()
    controller.sync(behind, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS / 2)

    const blocked = { ...behind, systemBlocked: true, localDate: null }
    controller.sync(blocked, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS * 2)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(calls.refetchListFresh).not.toHaveBeenCalled()

    // 恢复后同一天只剩一次延迟复查，不会因为短暂阻断重置预算。
    controller.sync(behind, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(calls.refetchListFresh).toHaveBeenCalledTimes(1)

    controller.sync(blocked, calls)
    controller.sync(behind, calls)
    vi.advanceTimersByTime(SYSTEM_DATE_RECHECK_DELAY_MS * 4)
    expect(calls.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(calls.refetchListFresh).toHaveBeenCalledTimes(1)
    controller.dispose()
  })
})
