import { describe, expect, it } from 'vitest'
import type { DomainRow } from '@/api'
import { initialDomainListState, type DomainListState } from '../domain-list-query'
import {
  createSelection,
  pageSelectionState,
  removeSelected,
  resolveSelection,
  reconcileSelection,
  updateSelectedAfterEdit,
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
  registrar_site_id: null,
  registrar_account_id: null,
  dns_site_id: null,
  dns_account_id: null,
  is_free: false,
  purchase_amount: null,
  purchase_currency: null,
  renewal_amount: null,
  renewal_currency: null,
  registrar_site: null,
  registrar_account: null,
  dns_site: null,
  dns_account: null,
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

  it('stays empty in the debounce gap: a pending search input is already a condition change', () => {
    // 与站点页一致：勾选建立在已提交的搜索词之上，开始输入新词（尚未防抖提交）
    // 时列表还是旧结果，旧勾选必须立刻失效。
    const selection = togglePage(createSelection({ ...conditions, q: 'git' }), pageOne, true, {
      ...conditions,
      q: 'git',
    })
    expect(resolveSelection(selection, { ...conditions, q: 'gith' })).toEqual([])
    expect(reconcileSelection(selection, { ...conditions, q: 'gith' }).items).toEqual([])
  })

  it('ignores row toggles and select-all in the debounce gap so the selection stays empty', () => {
    // 已提交 q='git' 的整页勾选；用户开始输入 'gith' 的 300ms 间隙里列表仍是旧
    // 结果。行勾选与表头全选被忽略，不让新勾选绑定到尚未提交的搜索词上——否则
    // 防抖提交后条件吻合，这份勾选会存活，被勾的行却可能已不在新结果里。
    const committed = { ...conditions, q: 'git' }
    let selection = togglePage(createSelection(committed), pageOne, true, committed)
    const pending = { ...conditions, q: 'gith' }
    expect(resolveSelection(selection, pending)).toEqual([])
    selection = toggleDomain(selection, row(1), pending, { allowNew: false })
    selection = togglePage(selection, pageOne, true, pending, { allowNew: false })
    // 防抖提交后条件与待提交词一致，仍保持为空。
    expect(reconcileSelection(selection, pending).items).toEqual([])
    expect(resolveSelection(selection, pending)).toEqual([])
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
    { site: 9 },
    { sort: 'name' as const },
    { order: 'desc' as const },
  ])('clears selection when a query condition changes: %o', (change) => {
    const original = toggleDomain(createSelection(conditions), row(1), conditions)
    expect(reconcileSelection(original, { ...conditions, ...change }).items).toEqual([])
  })
})

describe('updateSelectedAfterEdit', () => {
  it('updates only the selected record and leaves other selections intact', () => {
    const selection = togglePage(createSelection(conditions), pageOne, true, conditions)
    const updated = updateSelectedAfterEdit(
      selection,
      { ...row(2), name: 'renamed.example' },
      conditions,
    )
    expect(updated.items).toEqual([
      { id: 1, name: 'domain-1.com' },
      { id: 2, name: 'renamed.example' },
      { id: 3, name: 'domain-3.com' },
    ])
    // 未勾选的记录编辑后原状态原样保留。
    expect(updateSelectedAfterEdit(updated, row(99), conditions)).toBe(updated)
  })

  it('updates the snapshot and keeps the row when the status and tag filters still match', () => {
    // 状态与标签都还在筛选范围内：只刷新名称快照，不移出勾选。
    const filtering = { ...conditions, status: 'expiring_soon' as const, tag: 'hosting' }
    const selection = toggleDomain(
      createSelection(filtering),
      { ...row(1), tags: ['hosting', 'blog'], status: 'expiring_soon' },
      filtering,
    )
    const edited = updateSelectedAfterEdit(
      selection,
      { ...row(1), name: 'renamed.example', tags: ['hosting'], status: 'expiring_soon' },
      filtering,
    )
    expect(edited.items).toEqual([{ id: 1, name: 'renamed.example' }])
  })

  it('drops the row when the status filter now hides it after the edit', () => {
    // 编辑把到期日改成已过期：状态筛选为 active 时该行会从列表消失，不能留在勾选里。
    const filtering = { ...conditions, status: 'active' as const }
    const selection = toggleDomain(createSelection(filtering), row(1), filtering)
    const edited = updateSelectedAfterEdit(selection, { ...row(1), status: 'expired' }, filtering)
    expect(edited.items).toEqual([])
  })

  it('drops the row when the tag filter no longer matches after the edit', () => {
    // 编辑移除了被筛选的标签：该行会从列表消失，不能留在勾选里。
    const filtering = { ...conditions, tag: 'hosting' }
    const selection = toggleDomain(
      createSelection(filtering),
      { ...row(1), tags: ['hosting'] },
      filtering,
    )
    const edited = updateSelectedAfterEdit(selection, { ...row(1), tags: ['blog'] }, filtering)
    expect(edited.items).toEqual([])
  })

  it('drops the row when neither link matches the site filter after the edit', () => {
    // 编辑清掉了被筛选的站点（注册商与 DNS 都不是它）：该行会从列表消失，不能留在勾选里。
    const filtering = { ...conditions, site: 3 }
    const selection = toggleDomain(
      createSelection(filtering),
      { ...row(1), registrar_site_id: 3 },
      filtering,
    )
    // 注册商换成别的站点、DNS 也不是筛选站点：退出筛选。
    const exited = updateSelectedAfterEdit(
      selection,
      { ...row(1), registrar_site_id: 4, dns_site_id: null },
      filtering,
    )
    expect(exited.items).toEqual([])
    // DNS 是筛选站点时仍然留在勾选里。
    const kept = updateSelectedAfterEdit(
      selection,
      { ...row(1), registrar_site_id: null, dns_site_id: 3 },
      filtering,
    )
    expect(kept.items).toEqual([{ id: 1, name: 'domain-1.com' }])
  })

  it('drops the row conservatively while a search filter is active', () => {
    // 域名搜索同时匹配名称与备注（服务端按 ASCII 小写折叠做字面子串匹配），前端不在此复刻该口径；
    // 有搜索词时编辑一律移出勾选，宁可多勾一次也不留下可能已不可见的记录。
    const searched = { ...conditions, q: 'alpha' }
    const selection = toggleDomain(createSelection(searched), row(1), searched)
    const edited = updateSelectedAfterEdit(selection, row(1), searched)
    expect(edited.items).toEqual([])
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

describe('date-dependent selection basis', () => {
  const basis = { clientDate: '2026-12-31', listDate: '2026-12-31' }
  const filtered = { ...conditions, status: 'expired' as const }

  it('clears a status-filtered selection when the client date changes and never resurrects on return', () => {
    const selected = toggleDomain(createSelection(filtered, [], basis), row(1), filtered)
    expect(resolveSelection(selected, filtered, basis)).toEqual([{ id: 1, name: 'domain-1.com' }])

    const nextDay = { clientDate: '2027-01-01', listDate: '2026-12-31' }
    const cleared = reconcileSelection(selected, filtered, nextDay)
    expect(cleared).not.toBe(selected)
    expect(cleared.items).toEqual([])
    expect(resolveSelection(cleared, filtered, nextDay)).toEqual([])
    // 回到原日期也不会复活旧选择。
    expect(reconcileSelection(cleared, filtered, basis).items).toEqual([])
    expect(resolveSelection(cleared, filtered, basis)).toEqual([])
  })

  it('clears when the server snapshot changes even though the client date did not', () => {
    const selected = toggleDomain(createSelection(filtered, [], basis), row(1), filtered)
    const newSnapshot = { clientDate: '2026-12-31', listDate: '2027-01-01' }
    const cleared = reconcileSelection(selected, filtered, newSnapshot)
    expect(cleared.items).toEqual([])
    expect(resolveSelection(selected, filtered, newSnapshot)).toEqual([])
    // 新快照下重新勾选可用，旧选择仍不复活。
    const rescanned = toggleDomain(cleared, row(2), filtered)
    expect(reconcileSelection(rescanned, filtered, newSnapshot).items).toEqual([
      { id: 2, name: 'domain-2.com' },
    ])
    expect(reconcileSelection(rescanned, filtered, newSnapshot).items).not.toEqual(
      resolveSelection(selected, filtered, newSnapshot),
    )
  })

  it('clears when either date or the timezone-blocked basis becomes unavailable', () => {
    const selected = toggleDomain(createSelection(filtered, [], basis), row(1), filtered)
    for (const unavailable of [
      { clientDate: null, listDate: null },
      { clientDate: null, listDate: '2026-12-31' },
      { clientDate: '2026-12-31', listDate: null },
    ]) {
      const cleared = reconcileSelection(selected, filtered, unavailable)
      expect(cleared.items).toEqual([])
      expect(resolveSelection(selected, filtered, unavailable)).toEqual([])
    }
  })

  it('preserves unfiltered selection across date changes and page/page-size changes', () => {
    const selected = togglePage(createSelection(conditions, [], basis), pageOne, true, conditions)
    const nextDay = { clientDate: '2027-01-01', listDate: '2027-01-01' }
    expect(reconcileSelection(selected, conditions, nextDay)).toBe(selected)
    expect(resolveSelection(selected, conditions, nextDay)).toEqual(selected.items)
    const nextPage: DomainListState = { ...conditions, page: 2 }
    const biggerPage: DomainListState = { ...conditions, pageSize: 100 }
    expect(reconcileSelection(selected, nextPage, nextDay)).toBe(selected)
    expect(reconcileSelection(selected, biggerPage, nextDay)).toBe(selected)
    // 无日期筛选的阻断也不清空，但由确认框守卫阻止误删。
    expect(reconcileSelection(selected, conditions, { clientDate: null, listDate: null })).toBe(
      selected,
    )
  })

  it('uses the list snapshot baseline for edit-exit checks instead of the returned stale status', () => {
    // 列表基准 2026-12-31 下，到期日 2026-12-31 推导为即将到期，已不在 expired 筛选内；
    // 编辑响应即使把 status 写成 expired，也必须按基准移出选择。
    const selectedAtBoundary = toggleDomain(
      createSelection(filtered, [], basis),
      { ...row(1), expires_on: '2026-12-31', status: 'expired' },
      filtered,
    )
    const exited = updateSelectedAfterEdit(
      selectedAtBoundary,
      {
        ...row(1),
        name: 'renamed.example',
        expires_on: '2026-12-31',
        status: 'expired',
      },
      filtered,
      basis,
    )
    expect(exited.items).toEqual([])

    // 反向：列表基准已是 2027-01-01，到期日 2026-12-31 推导为已过期仍在 expired 内；
    // 编辑响应沿用旧时点写 active 也不能把行移出选择，只更新名称快照。
    const nextBasis = { clientDate: '2027-01-01', listDate: '2027-01-01' }
    const selectedNextDay = toggleDomain(
      createSelection(filtered, [], nextBasis),
      { ...row(1), expires_on: '2026-12-31', status: 'expired' },
      filtered,
    )
    const kept = updateSelectedAfterEdit(
      selectedNextDay,
      {
        ...row(1),
        name: 'renamed.example',
        expires_on: '2026-12-31',
        status: 'active',
      },
      filtered,
      nextBasis,
    )
    expect(kept.items).toEqual([{ id: 1, name: 'renamed.example' }])
  })

  it('drops a status-filtered row conservatively when the list snapshot is unknown after edit', () => {
    const selected = toggleDomain(
      createSelection(filtered, [], basis),
      { ...row(1), status: 'expired' },
      filtered,
    )
    const cleared = updateSelectedAfterEdit(
      selected,
      { ...row(1), name: 'renamed.example', status: 'expired' },
      filtered,
      { clientDate: null, listDate: null },
    )
    expect(cleared.items).toEqual([])
  })
})
