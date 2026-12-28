import { describe, expect, it, vi } from 'vitest'
import {
  createDomainDateSync,
  MAX_DOMAIN_DATE_RECALIBRATIONS,
  type DomainDateSyncInput,
} from '../domain-date-sync'

const aligned: DomainDateSyncInput = {
  systemBlocked: false,
  localDate: '2026-12-31',
  snapshot: '2026-12-31',
  timeZoneKey: 'iana:Asia/Shanghai',
  systemStale: false,
}

const mismatch: DomainDateSyncInput = {
  ...aligned,
  localDate: '2027-01-01',
  snapshot: '2026-12-31',
}

function actions() {
  return { retrySystemDate: vi.fn(), refetchList: vi.fn() }
}

describe('createDomainDateSync', () => {
  it('recalibrates a mismatched snapshot a bounded number of times and resets when aligned', () => {
    const controller = createDomainDateSync()
    const first = actions()

    expect(controller.sync(mismatch, first)).toEqual({
      recalibrated: true,
      refreshedForSystem: false,
    })
    expect(first.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(first.refetchList).toHaveBeenCalledTimes(1)

    // 同一对日期的重复渲染不会无限重取。
    controller.sync(mismatch, first)
    controller.sync(mismatch, first)
    expect(first.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(first.refetchList).toHaveBeenCalledTimes(1)

    // 另一个旧快照仍可再尝试一次，但总次数有上限。
    const secondSnapshot = { ...mismatch, snapshot: '2026-12-30' }
    controller.sync(secondSnapshot, first)
    expect(first.retrySystemDate).toHaveBeenCalledTimes(MAX_DOMAIN_DATE_RECALIBRATIONS)
    expect(first.refetchList).toHaveBeenCalledTimes(MAX_DOMAIN_DATE_RECALIBRATIONS)
    controller.sync({ ...mismatch, snapshot: '2026-12-29' }, first)
    expect(first.retrySystemDate).toHaveBeenCalledTimes(MAX_DOMAIN_DATE_RECALIBRATIONS)
    expect(first.refetchList).toHaveBeenCalledTimes(MAX_DOMAIN_DATE_RECALIBRATIONS)

    // 快照与客户端日期对齐后清零，后续新的不一致仍可进行新的一轮有界校准。
    controller.sync({ ...mismatch, snapshot: '2027-01-01' }, first)
    expect(controller.sync(mismatch, first).recalibrated).toBe(true)
    expect(first.retrySystemDate).toHaveBeenCalledTimes(MAX_DOMAIN_DATE_RECALIBRATIONS + 1)
    expect(first.refetchList).toHaveBeenCalledTimes(MAX_DOMAIN_DATE_RECALIBRATIONS + 1)
  })

  it('gives each new client date its own bounded calibration budget', () => {
    const controller = createDomainDateSync()
    const first = actions()
    controller.sync(mismatch, first)
    controller.sync({ ...mismatch, snapshot: '2026-12-30' }, first)
    controller.sync({ ...mismatch, snapshot: '2026-12-29' }, first)
    expect(first.retrySystemDate).toHaveBeenCalledTimes(MAX_DOMAIN_DATE_RECALIBRATIONS)

    const nextDay = { ...mismatch, localDate: '2027-01-02', snapshot: '2027-01-01' }
    expect(controller.sync(nextDay, first).recalibrated).toBe(true)
    expect(first.retrySystemDate).toHaveBeenCalledTimes(MAX_DOMAIN_DATE_RECALIBRATIONS + 1)
  })

  it('does not recalibrate while blocked or when either date is unavailable', () => {
    const controller = createDomainDateSync()
    const calls = actions()
    for (const input of [
      { ...mismatch, systemBlocked: true },
      { ...mismatch, localDate: null },
      { ...mismatch, snapshot: null },
    ]) {
      expect(controller.sync(input, calls)).toEqual({
        recalibrated: false,
        refreshedForSystem: false,
      })
    }
    expect(calls.retrySystemDate).not.toHaveBeenCalled()
    expect(calls.refetchList).not.toHaveBeenCalled()
  })

  it('refetches the list once when the time zone changes to the same local date', () => {
    const controller = createDomainDateSync()
    const actionsSpy = actions()
    controller.sync(aligned, actionsSpy)
    expect(actionsSpy.refetchList).not.toHaveBeenCalled()

    const sameDateNewZone = { ...aligned, timeZoneKey: 'iana:UTC' }
    expect(controller.sync(sameDateNewZone, actionsSpy)).toEqual({
      recalibrated: false,
      refreshedForSystem: true,
    })
    expect(actionsSpy.retrySystemDate).not.toHaveBeenCalled()
    expect(actionsSpy.refetchList).toHaveBeenCalledTimes(1)

    controller.sync(sameDateNewZone, actionsSpy)
    expect(actionsSpy.refetchList).toHaveBeenCalledTimes(1)

    // 时区变化同时改变客户端日期与快照（新查询键自动重取）时，不再额外重复请求。
    controller.sync(
      { ...sameDateNewZone, localDate: '2027-01-01', snapshot: '2027-01-01' },
      actionsSpy,
    )
    expect(actionsSpy.refetchList).toHaveBeenCalledTimes(1)
  })

  it('refetches the list once when system settings recover from a stale refresh on the same date', () => {
    const controller = createDomainDateSync()
    const actionsSpy = actions()
    const stale = { ...aligned, systemStale: true }
    controller.sync(stale, actionsSpy)
    expect(actionsSpy.refetchList).not.toHaveBeenCalled()

    const recovered = { ...aligned, systemStale: false }
    expect(controller.sync(recovered, actionsSpy)).toEqual({
      recalibrated: false,
      refreshedForSystem: true,
    })
    expect(actionsSpy.retrySystemDate).not.toHaveBeenCalled()
    expect(actionsSpy.refetchList).toHaveBeenCalledTimes(1)
    controller.sync(recovered, actionsSpy)
    expect(actionsSpy.refetchList).toHaveBeenCalledTimes(1)
  })

  it('does not double refetch when recalibration already refetched the list', () => {
    const controller = createDomainDateSync()
    const actionsSpy = actions()
    controller.sync(aligned, actionsSpy)

    const next = {
      ...mismatch,
      timeZoneKey: 'iana:UTC',
      systemStale: true,
    }
    expect(controller.sync(next, actionsSpy)).toEqual({
      recalibrated: true,
      refreshedForSystem: false,
    })
    expect(actionsSpy.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(actionsSpy.refetchList).toHaveBeenCalledTimes(1)
  })
})
