import { describe, expect, it } from 'vitest'
import { createDomainBatchDeleteContextKey } from '../domain-batch-context'
import type { SelectionConditions, SelectionDateBasis } from '../domain-selection'

const unfiltered: SelectionConditions = {
  q: '',
  status: 'all',
  tag: null,
  site: null,
  sort: 'id',
  order: 'asc',
}

const statusFiltered: SelectionConditions = { ...unfiltered, status: 'expired' }

const items = [
  { id: 1, name: 'alpha.example' },
  { id: 2, name: 'beta.example' },
]

const basis: SelectionDateBasis = { clientDate: '2026-12-31', listDate: '2026-12-31' }

describe('createDomainBatchDeleteContextKey', () => {
  it('invalidates a status-filtered confirmation whenever either date changes or is unavailable', () => {
    const base = createDomainBatchDeleteContextKey({
      conditions: statusFiltered,
      dateBasis: basis,
      items,
      systemBlocked: false,
      listFailed: false,
    })
    expect(base).toEqual(expect.any(String))
    expect(base).toContain('dated:2026-12-31|2026-12-31')

    const clientChanged = createDomainBatchDeleteContextKey({
      conditions: statusFiltered,
      dateBasis: { clientDate: '2027-01-01', listDate: '2026-12-31' },
      items,
      systemBlocked: false,
      listFailed: false,
    })
    expect(clientChanged).not.toBe(base)

    const snapshotChanged = createDomainBatchDeleteContextKey({
      conditions: statusFiltered,
      dateBasis: { clientDate: '2026-12-31', listDate: '2027-01-01' },
      items,
      systemBlocked: false,
      listFailed: false,
    })
    expect(snapshotChanged).not.toBe(base)

    for (const unavailable of [
      { clientDate: null, listDate: '2026-12-31' },
      { clientDate: '2026-12-31', listDate: null },
      { clientDate: null, listDate: null },
    ] satisfies SelectionDateBasis[]) {
      expect(
        createDomainBatchDeleteContextKey({
          conditions: statusFiltered,
          dateBasis: unavailable,
          items,
          systemBlocked: false,
          listFailed: false,
        }),
      ).toBeNull()
    }
  })

  it('keeps an unfiltered selection confirmation stable across dates but blocks on system failure', () => {
    const base = createDomainBatchDeleteContextKey({
      conditions: unfiltered,
      dateBasis: basis,
      items,
      systemBlocked: false,
      listFailed: false,
    })
    expect(base).toEqual(expect.any(String))

    const nextDate = createDomainBatchDeleteContextKey({
      conditions: unfiltered,
      dateBasis: { clientDate: '2027-01-01', listDate: '2027-01-01' },
      items,
      systemBlocked: false,
      listFailed: false,
    })
    expect(nextDate).toBe(base)

    // 即使没有日期筛选，时区阻断或列表失败时旧确认也不能继续提交。
    expect(
      createDomainBatchDeleteContextKey({
        conditions: unfiltered,
        dateBasis: basis,
        items,
        systemBlocked: true,
        listFailed: false,
      }),
    ).toBeNull()
    expect(
      createDomainBatchDeleteContextKey({
        conditions: unfiltered,
        dateBasis: basis,
        items,
        systemBlocked: false,
        listFailed: true,
      }),
    ).toBeNull()
  })

  it('blocks a dated filter while the current list snapshot is unconfirmed but keeps unfiltered targets available', () => {
    const filteredInput = {
      conditions: statusFiltered,
      dateBasis: basis,
      items,
      systemBlocked: false,
      listFailed: false,
    }
    expect(
      createDomainBatchDeleteContextKey({ ...filteredInput, listUnconfirmed: true }),
    ).toBeNull()
    expect(createDomainBatchDeleteContextKey({ ...filteredInput, listUnconfirmed: false })).toEqual(
      expect.any(String),
    )

    const unfilteredConfirmed = createDomainBatchDeleteContextKey({
      ...filteredInput,
      conditions: unfiltered,
      listUnconfirmed: false,
    })
    const unfilteredPending = createDomainBatchDeleteContextKey({
      ...filteredInput,
      conditions: unfiltered,
      listUnconfirmed: true,
    })
    expect(unfilteredPending).toBe(unfilteredConfirmed)
    expect(unfilteredPending).toEqual(expect.any(String))
  })

  it('invalidates when selected targets change, are renamed or become empty', () => {
    const input = {
      conditions: unfiltered,
      dateBasis: basis,
      items,
      systemBlocked: false,
      listFailed: false,
    }
    const base = createDomainBatchDeleteContextKey(input)
    expect(
      createDomainBatchDeleteContextKey({
        ...input,
        items: [{ id: 1, name: 'renamed.example' }, items[1]!],
      }),
    ).not.toBe(base)
    expect(createDomainBatchDeleteContextKey({ ...input, items: [items[0]!] })).not.toBe(base)
    expect(createDomainBatchDeleteContextKey({ ...input, items: [] })).toBeNull()
  })
})
