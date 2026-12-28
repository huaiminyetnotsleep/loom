import { describe, expect, it } from 'vitest'
import {
  OPERATION_LOG_ACTIONS,
  OPERATION_LOG_ACTIONS_BY_MODULE,
  OPERATION_LOG_MODULES,
  OPERATION_LOG_REASON_CODES,
  OPERATION_LOG_RESULTS,
  OPERATION_LOG_BROWSERS,
  OPERATION_LOG_DEVICE_TYPES,
  OPERATION_LOG_OPERATING_SYSTEMS,
  OPERATION_LOG_CHANGED_FIELDS,
} from '@loom/contracts/operation-logs'
import { ApiError } from '@/api'
import {
  advanceOperationLogDetailSession,
  isOperationLogDetailSessionFresh,
  isOperationLogUnavailableError,
  operationLogTimeZoneErrorKind,
  selectOperationLogDetail,
  shouldRetryOperationLogDetail,
} from '../operation-log-query'
import {
  initialOperationLogListState,
  isOperationLogActionAllowed,
  operationLogListReducer,
} from '../operation-log-list-query'
import { makeOperationLogDetail } from './fixtures'

describe('operation log detail query policy', () => {
  it('does not retry 4xx detail errors but retries network and 5xx failures up to the limit', () => {
    expect(shouldRetryOperationLogDetail(0, new ApiError(404, 'not_found'))).toBe(false)
    expect(shouldRetryOperationLogDetail(0, new ApiError(400, 'invalid_id'))).toBe(false)
    expect(shouldRetryOperationLogDetail(0, new ApiError(401, 'unauthorized'))).toBe(false)
    expect(shouldRetryOperationLogDetail(0, new ApiError(500, 'internal_error'))).toBe(true)
    expect(shouldRetryOperationLogDetail(2, new ApiError(503, 'request_failed'))).toBe(true)
    expect(shouldRetryOperationLogDetail(3, new ApiError(500, 'internal_error'))).toBe(false)
    expect(shouldRetryOperationLogDetail(0, new Error('network'))).toBe(true)
  })

  it('classifies only explicit time zone API error codes as time zone errors', () => {
    expect(operationLogTimeZoneErrorKind(new ApiError(500, 'system_timezone_corrupted'))).toBe(
      'corrupted',
    )
    expect(operationLogTimeZoneErrorKind(new ApiError(500, 'system_timezone_unavailable'))).toBe(
      'unavailable',
    )
    expect(operationLogTimeZoneErrorKind(new ApiError(500, 'internal_error'))).toBeNull()
    expect(operationLogTimeZoneErrorKind(new ApiError(401, 'unauthorized'))).toBeNull()
    expect(operationLogTimeZoneErrorKind(new Error('Failed to fetch'))).toBeNull()
    expect(operationLogTimeZoneErrorKind(null)).toBeNull()
  })

  it('classifies missing/expired records as unavailable, not transient failures', () => {
    expect(isOperationLogUnavailableError(new ApiError(404, 'not_found'))).toBe(true)
    expect(isOperationLogUnavailableError(new ApiError(400, 'invalid_id'))).toBe(true)
    expect(isOperationLogUnavailableError(new ApiError(400, 'invalid_input'))).toBe(false)
    expect(isOperationLogUnavailableError(new ApiError(500, 'internal_error'))).toBe(false)
    expect(isOperationLogUnavailableError(new Error('network'))).toBe(false)
  })

  it('only accepts detail data whose id matches the currently shown record', () => {
    const detailOne = makeOperationLogDetail({ id: 1 })
    const detailTwo = makeOperationLogDetail({ id: 2 })
    expect(selectOperationLogDetail(2, detailOne)).toBeUndefined()
    expect(selectOperationLogDetail(2, detailTwo)).toBe(detailTwo)
    expect(selectOperationLogDetail(null, detailOne)).toBeUndefined()
    expect(selectOperationLogDetail(1, undefined)).toBeUndefined()
  })

  it('requires a success after each open, reopen or id switch before showing cached detail', () => {
    let session = advanceOperationLogDetailSession(null, 111, true, 1)
    expect(isOperationLogDetailSessionFresh(session, 111, 1)).toBe(false)
    expect(isOperationLogDetailSessionFresh(session, 111, 2)).toBe(true)

    session = advanceOperationLogDetailSession(session, 111, false, 2)
    expect(isOperationLogDetailSessionFresh(session, 111, 2)).toBe(true)
    session = advanceOperationLogDetailSession(session, 111, true, 2)
    expect(isOperationLogDetailSessionFresh(session, 111, 2)).toBe(false)
    expect(isOperationLogDetailSessionFresh(session, 111, 3)).toBe(true)

    session = advanceOperationLogDetailSession(session, 113, true, 4)
    expect(isOperationLogDetailSessionFresh(session, 113, 4)).toBe(false)
    expect(isOperationLogDetailSessionFresh(session, 111, 5)).toBe(false)
    expect(isOperationLogDetailSessionFresh(session, 113, 5)).toBe(true)
  })
})

describe('operation log action matrix', () => {
  it('keeps every result filter value available, including partial completion', () => {
    expect([...OPERATION_LOG_RESULTS]).toEqual(['success', 'failure', 'partial'])
  })

  it('aligns allowed actions with the closed contract matrix', () => {
    for (const module of OPERATION_LOG_MODULES) {
      for (const action of OPERATION_LOG_ACTIONS) {
        expect(isOperationLogActionAllowed(module, action)).toBe(
          (OPERATION_LOG_ACTIONS_BY_MODULE[module] as readonly string[]).includes(action),
        )
      }
    }
  })

  it('allows selecting result=partial for the list request', () => {
    const state = operationLogListReducer(initialOperationLogListState, {
      type: 'result',
      result: 'partial',
    })
    expect(state.result).toBe('partial')
    expect(OPERATION_LOG_ACTIONS_BY_MODULE.sites).toContain('set_accounts')
  })

  it('exposes closed enums for labels tests', () => {
    expect(OPERATION_LOG_REASON_CODES.length).toBe(14)
    expect(OPERATION_LOG_DEVICE_TYPES.length).toBe(5)
    expect(OPERATION_LOG_BROWSERS.length).toBe(7)
    expect(OPERATION_LOG_OPERATING_SYSTEMS.length).toBe(7)
    expect(OPERATION_LOG_CHANGED_FIELDS.accounts).toContain('site_ids')
  })
})
