import { describe, expect, it, vi } from 'vitest'
import {
  hasActiveOperationLogFilters,
  initialOperationLogListState,
  isOperationLogActionAllowed,
  OPERATION_LOGS_DEFAULT_PAGE_SIZE,
  operationLogListReducer,
  toOperationLogListParams,
} from '../operation-log-list-query'
import type { OperationLogListState } from '../operation-log-list-query'

function withState(overrides: Partial<OperationLogListState>): OperationLogListState {
  return { ...initialOperationLogListState, ...overrides }
}

describe('operation log list defaults', () => {
  it('starts on the last 7 days, all results, first page and 20 per page', () => {
    expect(initialOperationLogListState).toEqual({
      q: '',
      range: '7d',
      result: 'all',
      module: null,
      action: null,
      page: 1,
      pageSize: OPERATION_LOGS_DEFAULT_PAGE_SIZE,
    })
    expect(OPERATION_LOGS_DEFAULT_PAGE_SIZE).toBe(20)
  })

  it('sends only the range and paging defaults for the initial request', () => {
    expect(toOperationLogListParams(initialOperationLogListState)).toEqual({
      range: '7d',
      tzOffset: undefined,
      result: undefined,
      module: undefined,
      action: undefined,
      q: undefined,
      page: 1,
      pageSize: 20,
    })
  })

  it('sends the local tzOffset only for today, east-positive and west-negative', () => {
    const eastNow = new Date('2026-12-25T12:00:00.000Z')
    vi.spyOn(eastNow, 'getTimezoneOffset').mockReturnValue(-480)
    expect(toOperationLogListParams(withState({ range: 'today' }), eastNow)).toMatchObject({
      range: 'today',
      tzOffset: 480,
    })

    const westNow = new Date('2026-12-25T12:00:00.000Z')
    vi.spyOn(westNow, 'getTimezoneOffset').mockReturnValue(300)
    expect(toOperationLogListParams(withState({ range: 'today' }), westNow)).toMatchObject({
      range: 'today',
      tzOffset: -300,
    })

    // 非今天范围不发送浏览器时区，即便系统时区可用。
    expect(toOperationLogListParams(withState({ range: '14d' }), eastNow).tzOffset).toBeUndefined()
  })

  it('includes selected filters and committed search without blank values', () => {
    expect(
      toOperationLogListParams(
        withState({
          range: '30d',
          result: 'partial',
          module: 'sites',
          action: 'set_accounts',
          q: 'example',
          page: 3,
          pageSize: 50,
        }),
      ),
    ).toEqual({
      range: '30d',
      tzOffset: undefined,
      result: 'partial',
      module: 'sites',
      action: 'set_accounts',
      q: 'example',
      page: 3,
      pageSize: 50,
    })
  })
})

describe('operationLogListReducer condition changes', () => {
  it('trims search and resets to page 1 only when the committed term changes', () => {
    const state = withState({ page: 4 })
    expect(operationLogListReducer(state, { type: 'search', q: '  Example.COM  ' })).toEqual({
      ...state,
      q: 'Example.COM',
      page: 1,
    })
    expect(operationLogListReducer(state, { type: 'search', q: '   ' })).toBe(state)
  })

  it('resets page to 1 for range, result, module and action changes', () => {
    const base = withState({ page: 5 })
    expect(operationLogListReducer(base, { type: 'range', range: 'today' })).toMatchObject({
      range: 'today',
      page: 1,
    })
    expect(operationLogListReducer(base, { type: 'result', result: 'partial' })).toMatchObject({
      result: 'partial',
      page: 1,
    })
    expect(operationLogListReducer(base, { type: 'module', module: 'domains' })).toMatchObject({
      module: 'domains',
      page: 1,
    })
    expect(
      operationLogListReducer(withState({ page: 5, module: 'domains' }), {
        type: 'action',
        action: 'update',
      }),
    ).toMatchObject({ action: 'update', page: 1 })
  })

  it('returns the same state when a value is unchanged', () => {
    const base = withState({
      page: 3,
      range: '14d',
      result: 'failure',
      module: 'sites',
      action: 'toggle_active',
    })
    expect(operationLogListReducer(base, { type: 'range', range: '14d' })).toBe(base)
    expect(operationLogListReducer(base, { type: 'result', result: 'failure' })).toBe(base)
    expect(operationLogListReducer(base, { type: 'module', module: 'sites' })).toBe(base)
    expect(operationLogListReducer(base, { type: 'action', action: 'toggle_active' })).toBe(base)
  })

  it('clears an incompatible action when the module changes, and keeps a compatible one', () => {
    const withSetAccounts = withState({ page: 3, module: 'sites', action: 'set_accounts' })
    expect(operationLogListReducer(withSetAccounts, { type: 'module', module: 'domains' })).toEqual(
      {
        ...withSetAccounts,
        module: 'domains',
        action: null,
        page: 1,
      },
    )

    const withToggle = withState({ page: 3, module: 'sites', action: 'toggle_active' })
    expect(operationLogListReducer(withToggle, { type: 'module', module: 'accounts' })).toEqual({
      ...withToggle,
      module: 'accounts',
      action: 'toggle_active',
      page: 1,
    })
  })

  it('rejects selecting an action that is not available for the chosen module', () => {
    const domains = withState({ module: 'domains', page: 3 })
    expect(operationLogListReducer(domains, { type: 'action', action: 'set_accounts' })).toBe(
      domains,
    )
    expect(isOperationLogActionAllowed('domains', 'set_accounts')).toBe(false)
    expect(isOperationLogActionAllowed(null, 'set_accounts')).toBe(true)
    expect(isOperationLogActionAllowed('sites', 'set_accounts')).toBe(true)
    expect(isOperationLogActionAllowed('sites', null)).toBe(true)
  })

  it('clears only module and action when facet filters are cleared', () => {
    const active = withState({
      q: 'example',
      range: '30d',
      result: 'partial',
      module: 'sites',
      action: 'set_accounts',
      page: 3,
      pageSize: 50,
    })
    expect(operationLogListReducer(active, { type: 'clearFacetFilters' })).toEqual({
      ...active,
      module: null,
      action: null,
      page: 1,
    })
    const noFacets = withState({ module: null, action: null, page: 3 })
    expect(operationLogListReducer(noFacets, { type: 'clearFacetFilters' })).toBe(noFacets)
  })

  it('resetFilters returns to the last 7 days and clears all conditions while keeping page size', () => {
    const active = withState({
      q: 'example',
      range: 'today',
      result: 'partial',
      module: 'sites',
      action: 'set_accounts',
      page: 4,
      pageSize: 50,
    })
    expect(operationLogListReducer(active, { type: 'resetFilters' })).toEqual({
      q: '',
      range: '7d',
      result: 'all',
      module: null,
      action: null,
      page: 1,
      pageSize: 50,
    })
  })

  it('clamps page numbers and only accepts selectable page sizes', () => {
    const state = withState({ page: 3, range: '30d' })
    expect(operationLogListReducer(state, { type: 'page', page: 0 })).toMatchObject({ page: 1 })
    expect(operationLogListReducer(state, { type: 'page', page: 2 })).toMatchObject({ page: 2 })
    expect(operationLogListReducer(state, { type: 'pageSize', pageSize: 37 })).toBe(state)
    expect(operationLogListReducer(state, { type: 'pageSize', pageSize: 20 })).toBe(state)
    expect(operationLogListReducer(state, { type: 'pageSize', pageSize: 50 })).toMatchObject({
      pageSize: 50,
      page: 1,
      range: '30d',
    })
    const pageFive = withState({ page: 5 })
    expect(
      operationLogListReducer(pageFive, { type: 'clampPage', total: 45, pageSize: 20 }),
    ).toMatchObject({ page: 3 })
    expect(operationLogListReducer(pageFive, { type: 'clampPage', total: 100, pageSize: 20 })).toBe(
      pageFive,
    )
  })

  it('reports whether any condition is active', () => {
    expect(hasActiveOperationLogFilters(initialOperationLogListState)).toBe(false)
    expect(hasActiveOperationLogFilters(withState({ q: 'a' }))).toBe(true)
    expect(hasActiveOperationLogFilters(withState({ range: '30d' }))).toBe(true)
    expect(hasActiveOperationLogFilters(withState({ result: 'failure' }))).toBe(true)
    expect(hasActiveOperationLogFilters(withState({ module: 'auth' }))).toBe(true)
    expect(hasActiveOperationLogFilters(withState({ action: 'login', module: 'auth' }))).toBe(true)
    expect(
      hasActiveOperationLogFilters(
        operationLogListReducer(
          withState({ q: 'a', range: '30d', result: 'failure', module: 'auth', action: 'login' }),
          { type: 'resetFilters' },
        ),
      ),
    ).toBe(false)
  })
})
