import { describe, expect, it } from 'vitest'
import type { DomainRow } from '@/api'
import { initialDomainListState, type DomainListState } from '../domain-list-query'
import {
  createSelection,
  pageSelectionState,
  removeSelected,
  resolveSelection,
  reconcileSelection,
  updateSelected,
  toggleDomain,
  togglePage,
} from '../domain-selection'

// DomainListState 结构上包含 SelectionConditions 的五个字段，页码与每页条数不参与比较。
const conditions = initialDomainListState

const row = (id: number): DomainRow => ({
  id,
  name: `domain-${id}.com`,
  expires_on: '2027-01-31',
  notes: null,
  tags: [],
  registered_on: null,
  status: 'active',
})

const pageOne = [row(1), row(2), row(3)]
const pageTwo = [row(11), row(12)]

describe('resolveSelection', () => {
  it('returns the items when conditions match', () => {
    const selection = toggleDomain(createSelection(conditions), row(1), conditions)
    expect(resolveSelection(selection, conditions)).toHaveLength(1)
    expect(resolveSelection(selection, { ...conditions, status: 'expired' })).toEqual([])
  })
})

describe('reconcileSelection', () => {
  it('clears selection when conditions change and does not restore it when they change back', () => {
    const original = toggleDomain(createSelection(conditions), row(1), conditions)
    const changed = reconcileSelection(original, { ...conditions, status: 'expired' })
    const restored = reconcileSelection(changed, conditions)
    expect(restored.items).toEqual([])
  })

  it('preserves selection when only the page changes', () => {
    const original = toggleDomain(createSelection(conditions), row(1), conditions)
    const nextPage = { ...conditions, page: 2 }
    expect(reconcileSelection(original, nextPage)).toBe(original)
  })

  it('preserves selection when only the page size changes', () => {
    const original = toggleDomain(createSelection(conditions), row(1), conditions)
    // 与页面一致：把整个 DomainListState 作为条件传入（页码与每页条数被忽略）。
    const biggerPage: DomainListState = { ...conditions, pageSize: 100 }
    expect(reconcileSelection(original, biggerPage)).toBe(original)
    expect(resolveSelection(original, biggerPage)).toEqual([{ id: 1, name: 'domain-1.com' }])
  })

  it.each([
    { q: 'search' },
    { status: 'expired' as const },
    { tag: 'work' },
    { sort: 'name' as const },
    { order: 'desc' as const },
  ])('clears selection when a query condition changes: %o', (change) => {
    const original = toggleDomain(createSelection(conditions), row(1), conditions)
    expect(reconcileSelection(original, { ...conditions, ...change }).items).toEqual([])
  })
})

describe('updateSelected', () => {
  it('updates only the selected record and leaves other selections intact', () => {
    const selection = togglePage(createSelection(conditions), pageOne, true, conditions)
    const updated = updateSelected(selection, { ...row(2), name: 'renamed.example' }, conditions)
    expect(updated.items).toEqual([
      { id: 1, name: 'domain-1.com' },
      { id: 2, name: 'renamed.example' },
      { id: 3, name: 'domain-3.com' },
    ])
    expect(updateSelected(updated, row(99), conditions).items).toEqual(updated.items)
  })
})

describe('toggleDomain', () => {
  it('adds a domain when unchecked and removes it when checked again', () => {
    const added = toggleDomain(createSelection(conditions), row(1), conditions)
    expect(added.items).toEqual([{ id: 1, name: 'domain-1.com' }])
    const removed = toggleDomain(added, row(1), conditions)
    expect(removed.items).toEqual([])
  })

  it('appends newly checked domains in check order', () => {
    let selection = createSelection(conditions)
    selection = toggleDomain(selection, row(3), conditions)
    selection = toggleDomain(selection, row(1), conditions)
    expect(selection.items.map((item) => item.id)).toEqual([3, 1])
  })

  it('starts over from the new domain when the query conditions changed', () => {
    const stale = createSelection({ ...conditions, q: 'old' }, [{ id: 1, name: 'domain-1.com' }])
    const next = toggleDomain(stale, row(2), conditions)
    expect(next.items).toEqual([{ id: 2, name: 'domain-2.com' }])
  })
})

describe('togglePage', () => {
  it('selects the whole page after the existing picks', () => {
    let selection = toggleDomain(createSelection(conditions), row(12), conditions)
    selection = togglePage(selection, pageOne, true, conditions)
    expect(selection.items.map((item) => item.id)).toEqual([12, 1, 2, 3])
  })

  it('skips domains that are already selected when selecting the page', () => {
    let selection = toggleDomain(createSelection(conditions), row(2), conditions)
    selection = togglePage(selection, pageOne, true, conditions)
    expect(selection.items.map((item) => item.id)).toEqual([2, 1, 3])
  })

  it('deselects only the current page and keeps other pages', () => {
    let selection = togglePage(createSelection(conditions), pageOne, true, conditions)
    selection = togglePage(selection, pageTwo, true, conditions)
    selection = togglePage(selection, pageTwo, false, conditions)
    expect(selection.items.map((item) => item.id)).toEqual([1, 2, 3])
  })
})

describe('removeSelected', () => {
  it('removes one id and keeps the rest of the selection', () => {
    let selection = togglePage(createSelection(conditions), pageOne, true, conditions)
    selection = removeSelected(selection, 2, conditions)
    expect(selection.items.map((item) => item.id)).toEqual([1, 3])
  })
})

describe('pageSelectionState', () => {
  it('reports all, partial and none for the current page', () => {
    expect(pageSelectionState(new Set([1, 2, 3]), pageOne)).toBe('all')
    expect(pageSelectionState(new Set([1, 2]), pageOne)).toBe('partial')
    expect(pageSelectionState(new Set([11]), pageOne)).toBe('none')
  })

  it('treats an empty page as none', () => {
    expect(pageSelectionState(new Set([1]), [])).toBe('none')
  })
})
