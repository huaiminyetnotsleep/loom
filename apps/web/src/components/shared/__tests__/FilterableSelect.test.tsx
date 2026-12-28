import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FilterableSelect, filterSelectOptions } from '../FilterableSelect'
import type { FilterableSelectOption } from '../FilterableSelect'
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command'

const options: FilterableSelectOption[] = [
  { value: '11', label: 'GitHub' },
  { value: '4', label: 'Vercel' },
  { value: '8', label: 'Cloudflare 中国' },
]

describe('filterSelectOptions', () => {
  it('returns the full list for an empty or blank query', () => {
    expect(filterSelectOptions(options, '')).toEqual(options)
    expect(filterSelectOptions(options, '   ')).toEqual(options)
  })

  it('matches contained substrings case-insensitively', () => {
    expect(filterSelectOptions(options, 'hub')).toEqual([options[0]])
    expect(filterSelectOptions(options, 'GITH')).toEqual([options[0]])
    expect(filterSelectOptions(options, 'erce')).toEqual([options[1]])
  })

  it('matches Chinese substrings the same way', () => {
    expect(filterSelectOptions(options, '中国')).toEqual([options[2]])
  })

  it('returns nothing when no label contains the query', () => {
    expect(filterSelectOptions(options, 'aliyun')).toEqual([])
  })

  it('matches extra keywords when provided while keeping label matching', () => {
    const withKeywords: FilterableSelectOption[] = [
      { value: 'Asia/Shanghai', label: '上海 · Asia/Shanghai', keywords: 'UTC+8 中国 china' },
      { value: 'Asia/Tokyo', label: '东京 · Asia/Tokyo', keywords: 'UTC+9 japan' },
    ]
    expect(filterSelectOptions(withKeywords, 'UTC+8')).toEqual([withKeywords[0]])
    expect(filterSelectOptions(withKeywords, 'china')).toEqual([withKeywords[0]])
    expect(filterSelectOptions(withKeywords, '东京')).toEqual([withKeywords[1]])
    expect(filterSelectOptions(withKeywords, 'japan')).toEqual([withKeywords[1]])
    expect(filterSelectOptions(withKeywords, 'paris')).toEqual([])
    // keywords 为空字符串（存在但无额外词）时仍匹配 label，不会误伤。
    const emptyKeywords: FilterableSelectOption[] = [{ value: 'a', label: 'Alpha', keywords: '' }]
    expect(filterSelectOptions(emptyKeywords, 'alp')).toEqual(emptyKeywords)
  })
})

describe('FilterableSelect trigger rendering', () => {
  it('renders a closed trigger with combobox semantics showing the placeholder', () => {
    const markup = renderToStaticMarkup(
      <FilterableSelect
        options={options}
        value={null}
        onValueChange={() => {}}
        placeholder="全部标签"
        ariaLabel="标签筛选"
      />,
    )

    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('aria-haspopup="listbox"')
    expect(markup).toContain('aria-label="标签筛选"')
    // 未选中：占位文案直接显示并标出 data-placeholder（配套置灰样式）。
    expect(markup).toContain('data-placeholder=""')
    expect(markup).toContain('全部标签')
    expect(markup).toContain('truncate')
    // 选项列表挂在打开后的浮层里，不在静态标记中。
    expect(markup).not.toContain('GitHub')
  })

  it('shows the selected label and drops the placeholder mark', () => {
    const markup = renderToStaticMarkup(
      <FilterableSelect
        options={options}
        value="4"
        onValueChange={() => {}}
        placeholder="全部"
        ariaLabel="筛选"
      />,
    )

    expect(markup).toContain('Vercel')
    // 选中后不再标占位（类名里的 data-placeholder: 变体不算属性本身）。
    expect(markup).not.toContain('data-placeholder=""')
  })

  it('marks the trigger invalid, described and disabled on demand', () => {
    const markup = renderToStaticMarkup(
      <FilterableSelect
        options={options}
        value={null}
        onValueChange={() => {}}
        placeholder="先选站点"
        ariaLabel="账号"
        ariaInvalid
        ariaDescribedBy="field-error"
        disabled
      />,
    )

    const trigger = markup.match(/<button[^>]*>/)?.[0] ?? ''
    expect(trigger).toContain('disabled=""')
    expect(trigger).toContain('aria-invalid="true"')
    expect(trigger).toContain('aria-describedby="field-error"')
    expect(markup).toContain('先选站点')
  })

  it('marks aria-disabled without native disabled so focus is preserved', () => {
    const markup = renderToStaticMarkup(
      <FilterableSelect
        options={options}
        value={null}
        onValueChange={() => {}}
        placeholder="先选站点"
        ariaLabel="账号"
        ariaDisabled
      />,
    )

    const trigger = markup.match(/<button[^>]*>/)?.[0] ?? ''
    expect(trigger).toContain('aria-disabled="true"')
    expect(trigger).not.toContain('disabled=""')
    expect(trigger).toContain('aria-disabled:cursor-not-allowed')
  })
})

describe('ui/popover and ui/command static rendering', () => {
  // Popover 的内容挂在 Portal 里，静态渲染出不来（触发器已在上面的用例里覆盖）；
  // 这里单独静态渲染 ui/command，确认其结构不报错且 shouldFilter={false} 时选项照常出现。
  it('renders command items with shouldFilter disabled without errors', () => {
    const markup = renderToStaticMarkup(
      <Command shouldFilter={false} loop>
        <CommandList>
          <CommandItem value="a" onSelect={() => {}}>
            alpha
          </CommandItem>
        </CommandList>
      </Command>,
    )

    expect(markup).toContain('alpha')
    expect(markup).toContain('cmdk-item')
  })

  it('exposes the given label as the listbox name and as the input name target', () => {
    const markup = renderToStaticMarkup(
      <Command shouldFilter={false} loop label="标签筛选">
        <CommandInput value="" onValueChange={() => {}} />
        <CommandList label="标签筛选">
          <CommandItem value="a" onSelect={() => {}}>
            alpha
          </CommandItem>
        </CommandList>
      </Command>,
    )

    // 列表的 aria-label 用传入的名称，不再出现 cmdk 默认的英文 "Suggestions"。
    expect(markup).toContain('role="listbox"')
    expect(markup).toContain('aria-label="标签筛选"')
    expect(markup).not.toContain('Suggestions')
    // 输入框的 aria-labelledby 指向根节点渲染的隐藏 label，其内容是同一个名称。
    const input = markup.match(/<input[^>]*>/)?.[0] ?? ''
    const labelledBy = /aria-labelledby="([^"]+)"/.exec(input)?.[1]
    expect(labelledBy).toBeTruthy()
    expect(markup).toContain(`id="${labelledBy}"`)
    expect(markup).toContain('>标签筛选</label>')
  })
})
