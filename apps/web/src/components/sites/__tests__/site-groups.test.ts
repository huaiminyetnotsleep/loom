import { describe, expect, it } from 'vitest'
import type { SiteListRow } from '@/api'
import {
  FAVORITES_GROUP_FALLBACK_LABEL,
  FAVORITES_GROUP_ID,
  FAVORITES_GROUP_LABEL,
  UNCATEGORIZED_GROUP_LABEL,
  buildCategoryGroups,
  buildSiteGroups,
  pickFavoriteSites,
} from '../site-groups'

function site(overrides: Partial<SiteListRow> & Pick<SiteListRow, 'id' | 'name'>): SiteListRow {
  return {
    url: `https://${overrides.id}.example.com`,
    category: null,
    account_count: 0,
    icon_url: null,
    notes: null,
    is_active: true,
    ...overrides,
  }
}

describe('buildCategoryGroups', () => {
  it('groups sites by category and sorts group names in Chinese natural order', () => {
    const groups = buildCategoryGroups([
      site({ id: 1, name: 'b', category: '博客' }),
      site({ id: 2, name: 'a', category: 'AI 工具' }),
      site({ id: 3, name: 'g', category: '工具' }),
      site({ id: 4, name: 'j', category: '家庭服务' }),
    ])

    expect(groups.map((group) => group.name)).toEqual(['AI 工具', '博客', '工具', '家庭服务'])
  })

  it('sorts numbered names by numeric value instead of lexicographic order', () => {
    const groups = buildCategoryGroups([
      site({ id: 1, name: 'a', category: '环境 10' }),
      site({ id: 2, name: 'b', category: '环境 2' }),
    ])

    expect(groups.map((group) => group.name)).toEqual(['环境 2', '环境 10'])
  })

  it('merges uncategorized sites into one group labelled 未分类 that sorts like a name', () => {
    const groups = buildCategoryGroups([
      site({ id: 1, name: 'no-cat-a' }),
      site({ id: 2, name: 'no-cat-b', category: '' }),
      site({ id: 3, name: 'c', category: '博客' }),
    ])

    expect(groups.map((group) => group.name)).toEqual(['博客', UNCATEGORIZED_GROUP_LABEL])
    const uncategorized = groups.find((group) => group.name === UNCATEGORIZED_GROUP_LABEL)
    expect(uncategorized?.sites.map((row) => row.id)).toEqual([1, 2])
  })

  it('keeps a real category named 未分类 separate from unset categories', () => {
    // 用户真实填写的分类「未分类」与未设置分类是两回事：分组、计数、id 都不能合并。
    const groups = buildCategoryGroups([
      site({ id: 1, name: 'real-a', category: '未分类' }),
      site({ id: 2, name: 'real-b', category: ' 未分类 ' }),
      site({ id: 3, name: 'unset-a' }),
      site({ id: 4, name: 'unset-b', category: '   ' }),
    ])

    const byName = new Map(groups.map((group) => [group.name, group]))
    // 真实分类按原名成组（工具栏按「未分类」筛选命中的就是这些站点）。
    expect(byName.get('未分类')?.sites.map((row) => row.id)).toEqual([1, 2])
    // 空白/null 归入区分文案组，计数只含未设置的站点。
    expect(byName.get('未分类（未设置）')?.sites.map((row) => row.id)).toEqual([3, 4])
    expect(groups).toHaveLength(2)
    // 两组 id 互不相同，导航锚点一一对应。
    const ids = groups.map((group) => group.id)
    expect(new Set(ids).size).toBe(2)
    expect(ids).toContain('site-category-未分类')
    // 组内顺序保持服务端顺序。
    expect(byName.get('未分类')?.sites.map((row) => row.name)).toEqual(['real-a', 'real-b'])
  })

  it('still labels the unset group 未分类 when no real category shares the name', () => {
    const groups = buildCategoryGroups([site({ id: 1, name: 'no-cat' })])
    expect(groups.map((group) => group.name)).toEqual(['未分类'])
    expect(groups[0].id).toBe('site-category-未分类')
  })

  it('avoids renaming conflicts when 未分类（未设置） is also a real category', () => {
    const groups = buildCategoryGroups([
      site({ id: 1, name: 'a', category: '未分类' }),
      site({ id: 2, name: 'b', category: '未分类（未设置）' }),
      site({ id: 3, name: 'c' }),
    ])

    const names = groups.map((group) => group.name)
    expect(names).toContain('未分类')
    expect(names).toContain('未分类（未设置）')
    // 两个候选名都被占用时追加序号，避免空分类组再撞名。
    expect(names).toContain('未分类（未设置 2）')
    expect(new Set(names).size).toBe(names.length)
    const unset = groups.find((group) => group.sites.some((row) => row.id === 3))
    expect(unset?.name).toBe('未分类（未设置 2）')
  })

  it('keeps the server order inside each group', () => {
    const groups = buildCategoryGroups([
      site({ id: 3, name: 'third', category: '工具' }),
      site({ id: 1, name: 'first', category: '工具' }),
      site({ id: 2, name: 'second', category: '工具' }),
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0].sites.map((row) => row.id)).toEqual([3, 1, 2])
  })

  it('assigns unique DOM ids to groups even when slugs collide', () => {
    const groups = buildCategoryGroups([
      site({ id: 1, name: 'a', category: 'a b' }),
      site({ id: 2, name: 'b', category: 'a-b' }),
      site({ id: 3, name: 'c', category: '!!!' }),
    ])

    const ids = groups.map((group) => group.id)
    expect(new Set(ids).size).toBe(ids.length)
    // 「a b」与「a-b」折叠出同一个 slug，后者追加序号区分（先后顺序取决于排序，按名查找）。
    const idByName = new Map(groups.map((group) => [group.name, group.id]))
    expect(new Set([idByName.get('a b'), idByName.get('a-b')])).toEqual(
      new Set(['site-category-a-b', 'site-category-a-b-2']),
    )
    // 特殊字符全被折叠时用 group 兜底，仍保持唯一。
    expect(idByName.get('!!!')).toBe('site-category-group')
  })

  it('keeps special characters and mixed case names as readable group labels', () => {
    const groups = buildCategoryGroups([
      site({ id: 1, name: 'a', category: '   前后空格   ' }),
      site({ id: 2, name: 'b', category: 'Ops/运维' }),
    ])

    expect(groups.map((group) => group.name)).toEqual(['Ops/运维', '前后空格'])
    expect(groups[1].id).toBe('site-category-前后空格')
  })

  it('returns an empty list for no sites', () => {
    expect(buildCategoryGroups([])).toEqual([])
  })
})

describe('pickFavoriteSites', () => {
  it('keeps favorites order and drops deleted or filtered-out sites', () => {
    const sites = [
      site({ id: 3, name: 'c' }),
      site({ id: 1, name: 'a' }),
      site({ id: 2, name: 'b' }),
    ]

    // siteIds 来自服务端（主键列表，无重复）；列表里已不存在的 id 自然滤除。
    expect(pickFavoriteSites(sites, [2, 1, 99])).toEqual([
      site({ id: 2, name: 'b' }),
      site({ id: 1, name: 'a' }),
    ])
    expect(pickFavoriteSites(sites, [])).toEqual([])
    expect(pickFavoriteSites([], [1, 2])).toEqual([])
  })
})

describe('buildSiteGroups', () => {
  it('prepends the favorites group in favorites order before category groups', () => {
    const sites = [
      site({ id: 1, name: 'a', category: '工具' }),
      site({ id: 2, name: 'b', category: '博客' }),
      site({ id: 3, name: 'c' }),
    ]
    const groups = buildSiteGroups(sites, [3, 1])

    expect(groups[0]).toMatchObject({
      id: FAVORITES_GROUP_ID,
      name: FAVORITES_GROUP_LABEL,
      favorite: true,
    })
    expect(groups[0].sites.map((row) => row.name)).toEqual(['c', 'a'])
    // 普通分组保持原有顺序与 id，不受常用分组影响。
    expect(groups.slice(1).map((group) => group.name)).toEqual([
      '博客',
      '工具',
      UNCATEGORIZED_GROUP_LABEL,
    ])
    expect(groups.slice(1).every((group) => !group.favorite)).toBe(true)
  })

  it('shows the favorites group only when a favorited site matches the filter', () => {
    const sites = [site({ id: 1, name: 'a', category: '工具' })]

    expect(buildSiteGroups(sites, []).every((group) => !group.favorite)).toBe(true)
    expect(buildSiteGroups(sites, [99]).every((group) => !group.favorite)).toBe(true)
    expect(buildSiteGroups([], [1])).toEqual([])
  })

  it('yields the plain label to a real category with the same name', () => {
    const sites = [
      site({ id: 1, name: 'a', category: FAVORITES_GROUP_LABEL }),
      site({ id: 2, name: 'b' }),
    ]
    const groups = buildSiteGroups(sites, [2])

    // 真实分类永远保留原名；常用分组改用区分名，且用固定 id，与分类 slug 命名空间隔离。
    expect(groups[0]).toMatchObject({
      id: FAVORITES_GROUP_ID,
      name: FAVORITES_GROUP_FALLBACK_LABEL,
    })
    expect(groups.map((group) => group.name)).toEqual([
      FAVORITES_GROUP_FALLBACK_LABEL,
      FAVORITES_GROUP_LABEL,
      UNCATEGORIZED_GROUP_LABEL,
    ])
  })

  it('appends numeric suffixes when even the fallback label is taken', () => {
    const sites = [
      site({ id: 1, name: 'a', category: FAVORITES_GROUP_LABEL }),
      site({ id: 2, name: 'b', category: FAVORITES_GROUP_FALLBACK_LABEL }),
      site({ id: 3, name: 'c' }),
    ]
    const groups = buildSiteGroups(sites, [3])

    expect(groups[0].name).toBe('常用站点（收藏 2）')
    const names = groups.map((group) => group.name)
    expect(new Set(names).size).toBe(names.length)
  })
})
