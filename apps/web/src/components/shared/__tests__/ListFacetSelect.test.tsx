import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  ListFacetSelect,
  facetOptionValue,
  facetOptionsForValue,
  facetValueFromSelection,
} from '../ListFacetSelect'
import type { ListFacetOption } from '../ListFacetSelect'

/** 按名称取值的选项（标签、分类的现状）。 */
const nameOptions: ListFacetOption[] = [
  { name: 'work', count: 2 },
  { name: 'life', count: 1 },
]

/** 带自定义取值的选项（站点：取值是编号的字符串形式）。 */
const valueOptions: ListFacetOption[] = [
  { name: 'GitHub', count: 3, value: '11' },
  { name: 'Vercel', count: 1, value: '4' },
]

describe('facetOptionValue', () => {
  it('uses the explicit value when provided and the name otherwise', () => {
    expect(facetOptionValue({ name: 'GitHub', count: 0, value: '11' })).toBe('11')
    expect(facetOptionValue({ name: 'work', count: 0 })).toBe('work')
  })
})

describe('facetOptionsForValue (name-valued options)', () => {
  it('returns the list untouched when nothing is selected', () => {
    expect(facetOptionsForValue(nameOptions, null)).toBe(nameOptions)
  })

  it('keeps the list when the current name is still present', () => {
    expect(facetOptionsForValue(nameOptions, 'work')).toBe(nameOptions)
  })

  it('appends the current name as a zero-count item when it is missing', () => {
    const padded = facetOptionsForValue(nameOptions, 'gone')

    expect(padded).toHaveLength(3)
    expect(padded[2]).toEqual({ name: 'gone', count: 0, value: 'gone' })
  })
})

describe('facetOptionsForValue (value-valued options)', () => {
  it('returns the list untouched when nothing is selected', () => {
    expect(facetOptionsForValue(valueOptions, null)).toBe(valueOptions)
  })

  it('matches the current value against custom values, not names', () => {
    expect(facetOptionsForValue(valueOptions, '11')).toBe(valueOptions)
    // 名称恰好等于另一个选项的取值时，仍按取值匹配，不按名称。
    const mixed: ListFacetOption[] = [{ name: '11', count: 1 }, ...valueOptions]
    expect(facetOptionsForValue(mixed, '11')).toBe(mixed)
  })

  it('appends a labelled zero-count item when the current value is missing', () => {
    const padded = facetOptionsForValue(valueOptions, '99', '站点（已无账号）')

    expect(padded).toHaveLength(3)
    expect(padded[2]).toEqual({ name: '站点（已无账号）', count: 0, value: '99' })
  })

  it('falls back to the raw value as the label without a missing label', () => {
    const padded = facetOptionsForValue(valueOptions, '99')

    expect(padded[2]?.name).toBe('99')
    expect(padded[2]?.value).toBe('99')
  })
})

describe('facetValueFromSelection', () => {
  it('maps selections back to names for name-valued options', () => {
    expect(facetValueFromSelection('tag:', 'tag:work')).toBe('work')
    expect(facetValueFromSelection('tag:', 'all')).toBeNull()
  })

  it('maps selections back to custom values for value-valued options', () => {
    expect(facetValueFromSelection('site:', 'site:11')).toBe('11')
    expect(facetValueFromSelection('site:', 'site:4')).toBe('4')
    expect(facetValueFromSelection('site:', 'all')).toBeNull()
  })
})

describe('a facet item literally named all', () => {
  it('selects to the prefixed value and maps back to the name, distinct from the bare all', () => {
    // 名称恰好叫 all 的标签：选项取值是名称本身（组件拼上 tag: 前缀后是
    // tag:all），与表示全部的裸 all 不是同一个取值。
    expect(facetOptionValue({ name: 'all', count: 1 })).toBe('all')

    // 当前值 all（选中了名叫 all 的标签）能在候选里按取值找回，不补零数量项，
    // 触发器不会错误显示成「全部」。
    const options: ListFacetOption[] = [{ name: 'all', count: 1 }]
    expect(facetOptionsForValue(options, 'all')).toBe(options)

    // 选它映射回名称 all；选「全部」项（裸 all，不带前缀）映射回 null。
    expect(facetValueFromSelection('tag:', 'tag:all')).toBe('all')
    expect(facetValueFromSelection('tag:', 'all')).toBeNull()
  })
})

describe('ListFacetSelect rendering', () => {
  it('renders the trigger showing the all label with options kept out of static markup', () => {
    const markup = renderToStaticMarkup(
      <ListFacetSelect
        prefix="tag:"
        options={nameOptions}
        value={null}
        onChange={() => {}}
        allLabel="全部标签"
        ariaLabel="标签筛选"
      />,
    )

    expect(markup).toContain('aria-label="标签筛选"')
    // 触发器直接显示当前项文案：未筛选时是「全部」项的文案。
    expect(markup).toContain('全部标签')
    // 下拉选项仍挂在打开后的浮层里，静态标记看不到。
    expect(markup).not.toContain('work')
  })
})
