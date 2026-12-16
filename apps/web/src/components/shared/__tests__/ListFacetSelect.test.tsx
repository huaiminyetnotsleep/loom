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

describe('ListFacetSelect rendering', () => {
  it('renders the trigger with its aria label and keeps options in the portal', () => {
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
    // 下拉选项挂在 Portal 里，静态标记看不到。
    expect(markup).not.toContain('全部标签')
    expect(markup).not.toContain('work')
  })
})
