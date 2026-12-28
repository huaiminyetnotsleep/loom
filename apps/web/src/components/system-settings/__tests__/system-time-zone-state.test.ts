import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/client'
import { SystemSettingsRequestTimeoutError } from '@/api/system-settings'
import {
  deriveSystemTimeZoneState,
  type SystemTimeZoneQuerySnapshot,
} from '../system-time-zone-state'

const SHANGHAI = { kind: 'iana', name: 'Asia/Shanghai' } as const
const data = { timeZone: SHANGHAI }

function query(overrides: Partial<SystemTimeZoneQuerySnapshot> = {}): SystemTimeZoneQuerySnapshot {
  return {
    status: 'pending',
    data: undefined,
    error: null,
    fetchStatus: 'idle',
    dataUpdatedAt: 0,
    ...overrides,
  }
}

describe('deriveSystemTimeZoneState', () => {
  it('reports loading without any fallback zone while the first read is pending', () => {
    expect(
      deriveSystemTimeZoneState({
        query: query({ fetchStatus: 'fetching' }),
        sync: { epoch: 1, fatalErrorKind: null, lastErrorKind: null, dataEpoch: null },
        sessionEpoch: 1,
        manualRetrying: false,
      }),
    ).toEqual({
      status: 'loading',
      timeZone: null,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
      retrying: false,
      showError: false,
    })
  })

  it('reports fresh ready data with updatedAt when successful', () => {
    expect(
      deriveSystemTimeZoneState({
        query: query({ status: 'success', data, dataUpdatedAt: 1234 }),
        sync: { epoch: 1, fatalErrorKind: null, lastErrorKind: null, dataEpoch: 1 },
        sessionEpoch: 1,
        manualRetrying: false,
      }),
    ).toMatchObject({
      status: 'ready',
      timeZone: SHANGHAI,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
      updatedAt: 1234,
      showError: false,
    })
  })

  it.each([
    ['network', new TypeError('Failed to fetch')],
    ['timeout', new SystemSettingsRequestTimeoutError()],
    ['unavailable', new ApiError(503, 'service_down')],
  ] as const)(
    'keeps cached data on recoverable %s errors but marks it stale',
    (expectedKind, error) => {
      expect(
        deriveSystemTimeZoneState({
          query: query({ status: 'error', data, error, dataUpdatedAt: 999 }),
          sync: {
            epoch: 1,
            fatalErrorKind: null,
            lastErrorKind: expectedKind,
            dataEpoch: 1,
          },
          sessionEpoch: 1,
          manualRetrying: false,
        }),
      ).toEqual({
        status: 'ready',
        timeZone: SHANGHAI,
        errorKind: null,
        stale: true,
        refreshErrorKind: expectedKind,
        updatedAt: 999,
        retrying: false,
        showError: true,
      })
    },
  )

  it.each([
    ['corrupted', new ApiError(500, 'system_timezone_corrupted')],
    ['invalid', new ApiError(400, 'invalid_request')],
    ['unauthorized', new ApiError(401, 'unauthorized')],
    ['unknown', new ApiError(404, 'not_found')],
  ] as const)('never treats cached data as valid after fatal %s', (expectedKind, error) => {
    expect(
      deriveSystemTimeZoneState({
        query: query({ status: 'error', data, error, dataUpdatedAt: 999 }),
        sync: {
          epoch: 1,
          fatalErrorKind: expectedKind,
          lastErrorKind: expectedKind,
          dataEpoch: 1,
        },
        sessionEpoch: 1,
        manualRetrying: false,
      }),
    ).toEqual({
      status: 'error',
      timeZone: null,
      errorKind: expectedKind,
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
      retrying: false,
      showError: true,
    })
  })

  it('preserves the error kind and retrying state when a no-data retry turns pending', () => {
    expect(
      deriveSystemTimeZoneState({
        query: query({ fetchStatus: 'fetching' }),
        sync: {
          epoch: 1,
          fatalErrorKind: null,
          lastErrorKind: 'unavailable',
          dataEpoch: null,
        },
        sessionEpoch: 1,
        manualRetrying: false,
      }),
    ).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'unavailable',
      retrying: true,
      showError: true,
    })

    expect(
      deriveSystemTimeZoneState({
        query: query({ fetchStatus: 'fetching' }),
        sync: {
          epoch: 1,
          fatalErrorKind: 'corrupted',
          lastErrorKind: 'network',
          dataEpoch: null,
        },
        sessionEpoch: 1,
        manualRetrying: true,
      }),
    ).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      retrying: true,
      showError: true,
    })
  })

  it('prefers sticky fatal memory over a later recoverable failure', () => {
    expect(
      deriveSystemTimeZoneState({
        query: query({
          status: 'error',
          data,
          error: new TypeError('Failed to fetch'),
          fetchStatus: 'idle',
        }),
        sync: {
          epoch: 1,
          fatalErrorKind: 'corrupted',
          lastErrorKind: 'network',
          dataEpoch: 1,
        },
        sessionEpoch: 1,
        manualRetrying: false,
      }),
    ).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      stale: false,
      refreshErrorKind: null,
    })
  })

  it('refuses old-session data and failure memory until the coordinator observes the new session', () => {
    expect(
      deriveSystemTimeZoneState({
        query: query({ status: 'success', data, dataUpdatedAt: 50 }),
        sync: {
          epoch: 1,
          fatalErrorKind: 'corrupted',
          lastErrorKind: 'network',
          dataEpoch: 1,
        },
        sessionEpoch: 2,
        manualRetrying: false,
      }),
    ).toMatchObject({
      status: 'loading',
      timeZone: null,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
      showError: false,
    })
  })

  it('does not treat cached data as valid when it belongs to another session epoch', () => {
    expect(
      deriveSystemTimeZoneState({
        query: query({
          status: 'error',
          data,
          error: new TypeError('Failed to fetch'),
          dataUpdatedAt: 50,
        }),
        sync: {
          epoch: 2,
          fatalErrorKind: null,
          lastErrorKind: 'network',
          dataEpoch: 1,
        },
        sessionEpoch: 2,
        manualRetrying: false,
      }),
    ).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'network',
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
    })
  })

  it('treats cancelled errors as non-errors and zero updatedAt as unavailable', () => {
    expect(
      deriveSystemTimeZoneState({
        query: query({ status: 'success', data, dataUpdatedAt: 0 }),
        sync: { epoch: 1, fatalErrorKind: null, lastErrorKind: null, dataEpoch: 1 },
        sessionEpoch: 1,
        manualRetrying: false,
      }),
    ).toMatchObject({ status: 'ready', timeZone: SHANGHAI, updatedAt: null })

    expect(
      deriveSystemTimeZoneState({
        query: query({
          error: new DOMException('aborted', 'AbortError'),
          fetchStatus: 'idle',
        }),
        sync: { epoch: 1, fatalErrorKind: null, lastErrorKind: null, dataEpoch: null },
        sessionEpoch: 1,
        manualRetrying: false,
      }),
    ).toMatchObject({ status: 'loading', timeZone: null, errorKind: null })
  })
})
