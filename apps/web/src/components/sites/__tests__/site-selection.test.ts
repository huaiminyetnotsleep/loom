import { describe, expect, it } from 'vitest'
import type { SiteRow } from '@/api'
import {
  createSelection,
  exitsActiveFilter,
  pageSelectionState,
  removeSelected,
  removeSelectedAfterToggle,
  resolveSelection,
  reconcileSelection,
  updateSelectedAfterEdit,
  togglePage,
  toggleSite,
} from '../site-selection'
import type { SiteSelectionConditions } from '../site-selection'

const conditions = (overrides: Partial<SiteSelectionConditions> = {}): SiteSelectionConditions => ({
  q: '',
  category: null,
  active: 'all',
  ...overrides,
})

const row = (id: number, overrides: Partial<SiteRow> = {}): SiteRow => ({
  id,
  name: `site-${id}.example`,
  url: `https://site-${id}.example`,
  category: null,
  icon_url: null,
  notes: null,
  is_active: true,
  ...overrides,
})

const pageOne = [row(1), row(2), row(3)]
const pageTwo = [row(11), row(12)]

describe('resolveSelection', () => {
  it('returns the items when conditions match', () => {
    const selection = toggleSite(createSelection(conditions()), row(1), conditions())
    expect(resolveSelection(selection, conditions())).toHaveLength(1)
    expect(resolveSelection(selection, conditions({ category: '工具' }))).toEqual([])
  })

  it('stays empty in the debounce gap: a pending search input is already a condition change', () => {
    // 勾选建立在已提交的搜索词之上；用户开始输入新词（尚未防抖提交）时，
    // 列表还是旧结果，勾选必须立刻失效，防止对即将变化的结果发起批量删除。
    const selection = togglePage(createSelection(conditions({ q: 'git' })), pageOne, true, {
      q: 'git',
      category: null,
      active: 'all',
    })
    expect(resolveSelection(selection, conditions({ q: 'gith' }))).toEqual([])
    expect(reconcileSelection(selection, conditions({ q: 'gith' })).items).toEqual([])
  })

  it('ignores row toggles and select-all in the debounce gap so the selection stays empty', () => {
    // 已提交 q='git' 的整页勾选；用户开始输入 'gith' 的 300ms 间隙里列表仍是旧
    // 结果。行勾选与表头全选被忽略，不让新勾选绑定到尚未提交的搜索词上——否则
    // 防抖提交后条件吻合，这份勾选会存活，被勾的行却可能已不在新结果里。
    const committed = conditions({ q: 'git' })
    let selection = togglePage(createSelection(committed), pageOne, true, committed)
    const pending = conditions({ q: 'gith' })
    expect(resolveSelection(selection, pending)).toEqual([])
    selection = toggleSite(selection, row(1), pending, { allowNew: false })
    selection = togglePage(selection, pageOne, true, pending, { allowNew: false })
    // 防抖提交后条件与待提交词一致，仍保持为空。
    expect(reconcileSelection(selection, pending).items).toEqual([])
    expect(resolveSelection(selection, pending)).toEqual([])
  })
})

describe('reconcileSelection', () => {
  it('clears selection when a filter changes and does not restore it when the filter changes back', () => {
    const original = toggleSite(createSelection(conditions()), row(1), conditions())
    const changed = reconcileSelection(original, conditions({ active: 'active' }))
    const restored = reconcileSelection(changed, conditions())
    expect(restored.items).toEqual([])
  })

  it.each([{ q: 'nas' }, { category: '工具' }, { active: 'inactive' as const }])(
    'clears selection when this condition changes: %o',
    (change) => {
      const original = toggleSite(createSelection(conditions()), row(1), conditions())
      expect(reconcileSelection(original, conditions(change)).items).toEqual([])
    },
  )
})

describe('toggleSite', () => {
  it('adds a site when unchecked and removes it when checked again', () => {
    const added = toggleSite(createSelection(conditions()), row(1), conditions())
    expect(added.items).toEqual([{ id: 1, name: 'site-1.example', url: 'https://site-1.example' }])
    const removed = toggleSite(added, row(1), conditions())
    expect(removed.items).toEqual([])
  })

  it('appends newly checked sites in check order and keeps cross-page items', () => {
    let selection = createSelection(conditions())
    selection = toggleSite(selection, row(11), conditions())
    selection = toggleSite(selection, row(1), conditions())
    expect(selection.items.map((item) => item.id)).toEqual([11, 1])
  })
})

describe('togglePage', () => {
  it('select-all adds the current page without duplicating already selected rows', () => {
    let selection = toggleSite(createSelection(conditions()), row(2), conditions())
    selection = togglePage(selection, pageOne, true, conditions())
    expect(selection.items.map((item) => item.id)).toEqual([2, 1, 3])
  })

  it('unselecting the page keeps selections on other pages', () => {
    let selection = toggleSite(createSelection(conditions()), row(11), conditions())
    selection = togglePage(selection, pageOne, true, conditions())
    expect(selection.items).toHaveLength(4)
    // 只取消当前页：第 2 页勾选的 11 保留。
    selection = togglePage(selection, pageOne, false, conditions())
    expect(selection.items.map((item) => item.id)).toEqual([11])
  })
})

describe('pageSelectionState', () => {
  it('reports none, all and partial for the current page and none for an empty page', () => {
    expect(pageSelectionState(new Set(), pageOne)).toBe('none')
    expect(pageSelectionState(new Set([1, 2, 3]), pageOne)).toBe('all')
    expect(pageSelectionState(new Set([1]), pageOne)).toBe('partial')
    expect(pageSelectionState(new Set([1]), [])).toBe('none')
    // 跨页勾选不影响本页状态：第 2 页未选时仍是 none。
    expect(pageSelectionState(new Set([1, 2, 3]), pageTwo)).toBe('none')
  })
})

describe('removeSelected', () => {
  it('removes only the deleted record and keeps the rest across pages', () => {
    let selection = togglePage(createSelection(conditions()), pageOne, true, conditions())
    selection = toggleSite(selection, row(11), conditions())
    selection = removeSelected(selection, 2, conditions())
    expect(selection.items.map((item) => item.id)).toEqual([1, 3, 11])
  })
})

describe('exitsActiveFilter', () => {
  it('tells whether the enabled filter hides the row after a toggle', () => {
    expect(exitsActiveFilter('all', false)).toBe(false)
    expect(exitsActiveFilter('active', false)).toBe(true)
    expect(exitsActiveFilter('active', true)).toBe(false)
    expect(exitsActiveFilter('inactive', true)).toBe(true)
    expect(exitsActiveFilter('inactive', false)).toBe(false)
  })
})

describe('removeSelectedAfterToggle', () => {
  it('removes the row from selection when the enabled filter now hides it', () => {
    const selection = toggleSite(createSelection(conditions({ active: 'active' })), row(1), {
      q: '',
      category: null,
      active: 'active',
    })
    const next = removeSelectedAfterToggle(selection, 1, false, conditions({ active: 'active' }))
    expect(next.items).toEqual([])
  })

  it('keeps the selection when no enabled filter hides the row', () => {
    const selection = toggleSite(createSelection(conditions()), row(1), conditions())
    expect(removeSelectedAfterToggle(selection, 1, false, conditions())).toBe(selection)
  })
})

describe('updateSelectedAfterEdit', () => {
  it('updates the name and url snapshot of the edited row and leaves others intact', () => {
    let selection = togglePage(createSelection(conditions()), pageOne, true, conditions())
    selection = toggleSite(selection, row(11), conditions())
    const edited = updateSelectedAfterEdit(
      selection,
      row(2, { name: 'renamed.example', url: 'https://renamed.example' }),
      conditions(),
    )
    expect(edited.items).toEqual([
      { id: 1, name: 'site-1.example', url: 'https://site-1.example' },
      { id: 2, name: 'renamed.example', url: 'https://renamed.example' },
      { id: 3, name: 'site-3.example', url: 'https://site-3.example' },
      { id: 11, name: 'site-11.example', url: 'https://site-11.example' },
    ])
    // 未勾选的记录编辑后原状态原样保留。
    expect(updateSelectedAfterEdit(edited, row(99), conditions())).toBe(edited)
  })

  it('drops the row when the enabled filter now hides it', () => {
    const active = conditions({ active: 'active' })
    const selection = toggleSite(createSelection(active), row(1, { is_active: true }), active)
    const next = updateSelectedAfterEdit(selection, row(1, { is_active: false }), active)
    expect(next.items).toEqual([])
  })

  it('drops the row when the edited category no longer matches the category filter', () => {
    const filtered = conditions({ category: '工具' })
    const selection = toggleSite(createSelection(filtered), row(1, { category: '工具' }), filtered)
    const next = updateSelectedAfterEdit(selection, row(1, { category: '博客' }), filtered)
    expect(next.items).toEqual([])
  })

  it('drops the row conservatively while a search filter is active', () => {
    // 搜索词同时匹配备注（服务端按 ASCII 小写折叠做字面子串匹配），前端不在此复刻该口径；
    // 有搜索词时编辑一律移出勾选，宁可多勾一次也不留下可能已不可见的记录。
    const searched = conditions({ q: 'nas' })
    const selection = toggleSite(createSelection(searched), row(1), searched)
    const next = updateSelectedAfterEdit(selection, row(1, { notes: '无关备注' }), searched)
    expect(next.items).toEqual([])
  })
})
