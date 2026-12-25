import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  DetailChipList,
  DetailEmptyValue,
  DetailNotes,
  DetailSheet,
  DetailSheetActions,
  retainLastNonNull,
} from '../DetailSheet'

vi.mock('@/components/ui/sheet', async () => {
  const { sheetTestStubs } = await import('./sheet-stubs')
  return sheetTestStubs
})

/** 抽取前抽屉里芯片类名的原字面量，供合并结果按集合比对（顺序不算）。 */
const BEFORE_CHIP_CLASS =
  'max-w-full break-all rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground'

const sortedClasses = (value: string) => value.split(' ').sort().join(' ')

describe('DetailSheet', () => {
  it('关闭时不渲染任何内容', () => {
    const markup = renderToStaticMarkup(
      <DetailSheet open={false} onOpenChange={() => {}} header={<h2>标题</h2>} />,
    )
    expect(markup).toBe('')
  })

  it('打开时按固定结构渲染头部、dl 字段行、备注块与底部操作栏', () => {
    const markup = renderToStaticMarkup(
      <DetailSheet
        open
        onOpenChange={() => {}}
        header={<h2>标题</h2>}
        footer={<button type="button">操作</button>}
        notes="备注内容"
      >
        <div>字段行</div>
      </DetailSheet>,
    )
    expect(markup).toContain('data-stub="sheet"')
    expect(markup).toContain('data-[side=right]:w-full')
    expect(markup).toContain('data-[side=right]:sm:max-w-md')
    expect(markup).toContain('<dl class="divide-y divide-border/50">')
    expect(markup).toContain('字段行')
    expect(markup).toContain('min-h-0 flex-1 overflow-y-auto px-4 py-2')
    expect(markup).toContain('标题')
    expect(markup).toContain('备注内容')
    expect(markup).toContain('操作')
  })

  it('notes 缺省时备注块显示「暂无备注」', () => {
    const markup = renderToStaticMarkup(<DetailSheet open onOpenChange={() => {}} />)
    expect(markup).toContain('暂无备注')
  })
})

describe('DetailChipList', () => {
  it('渲染芯片组并带可访问名称', () => {
    const markup = renderToStaticMarkup(
      <DetailChipList
        items={[
          { key: 'a', label: 'a' },
          { key: 'b', label: 'b' },
        ]}
        ariaLabel="标签"
      />,
    )
    expect(markup).toContain('aria-label="标签"')
    expect(markup).toContain('>a</span>')
    expect(markup).toContain('>b</span>')
  })

  it('芯片类名集合与抽取前的字面量一致（顺序除外）', () => {
    const markup = renderToStaticMarkup(
      <DetailChipList items={[{ key: 'a', label: 'a' }]} ariaLabel="标签" />,
    )
    const match = /<span class="([^"]+)">a<\/span>/.exec(markup)
    expect(match).not.toBeNull()
    expect(sortedClasses(match?.[1] ?? '')).toBe(sortedClasses(BEFORE_CHIP_CLASS))
  })

  it('列表为空时渲染与抽屉其他空值一致的占位', () => {
    const markup = renderToStaticMarkup(<DetailChipList items={[]} ariaLabel="标签" />)
    expect(markup).toContain('select-none text-muted-foreground/30')
    expect(markup).toContain('>—</span>')
  })
})

describe('DetailNotes', () => {
  it('有备注时按原文展示，换行保留', () => {
    const markup = renderToStaticMarkup(<DetailNotes notes={'第一行\n第二行'} />)
    expect(markup).toContain('whitespace-pre-wrap')
    expect(markup).toContain('第一行\n第二行')
  })

  it('没有备注时显示「暂无备注」占位', () => {
    const markup = renderToStaticMarkup(<DetailNotes notes={null} />)
    expect(markup).toContain('暂无备注')
  })
})

describe('DetailSheetActions', () => {
  const actions = (
    <DetailSheetActions onDelete={() => {}} onCreateFrom={() => {}} onEdit={() => {}} />
  )

  it('默认渲染删除、以此新建、编辑三个按钮，编辑不带 aria-disabled，底栏带 shrink-0', () => {
    const markup = renderToStaticMarkup(actions)
    expect(markup).toContain('删除')
    expect(markup).toContain('以此新建')
    expect(markup).toContain('编辑')
    expect(markup).not.toContain('aria-disabled')
    // 直接断言底栏元素自身，避免被 Button 基类自带的 shrink-0 满足。
    const footerClass = /<footer class="([^"]+)"/.exec(markup)?.[1] ?? ''
    expect(footerClass.split(' ')).toContain('shrink-0')
  })

  it('editDisabled 时编辑按钮标记 aria-disabled="true"', () => {
    const markup = renderToStaticMarkup(
      <DetailSheetActions
        onDelete={() => {}}
        onCreateFrom={() => {}}
        onEdit={() => {}}
        editDisabled
      />,
    )
    expect(markup).toContain('aria-disabled="true"')
  })
})

describe('DetailEmptyValue', () => {
  it('渲染与表格空值一致的「—」占位', () => {
    expect(renderToStaticMarkup(<DetailEmptyValue />)).toBe(
      '<span class="select-none text-muted-foreground/30">—</span>',
    )
  })
})

describe('retainLastNonNull', () => {
  const first = { id: 1 }
  const second = { id: 2 }

  it('首次即 null 时保持 null', () => {
    expect(retainLastNonNull(null, null)).toBeNull()
  })

  it('有新行时跟随新行，关闭清成 null 时保留上一次的行', () => {
    expect(retainLastNonNull(first, null)).toBe(first)
    expect(retainLastNonNull(null, first)).toBe(first)
    expect(retainLastNonNull(second, first)).toBe(second)
    expect(retainLastNonNull(null, second)).toBe(second)
  })
})
