import { describe, expect, it } from 'vitest'
import {
  SECTION_ACTIVATION_SLACK_PX,
  navScrollLeftFor,
  navScrollTopToKeepVisible,
  resolveActiveSection,
} from '../category-scroll'

const viewport = { scrollTop: 0, viewportHeight: 800, contentHeight: 2000, headerOffset: 56 }

/** 分组标题的文档偏移；量测值 = 文档偏移 − scrollTop，模拟真实 getBoundingClientRect。 */
const docTops = [
  { id: 'a', docTop: 300 },
  { id: 'b', docTop: 900 },
  { id: 'c', docTop: 1400 },
]

function measuredAt(scrollTop: number) {
  return docTops.map(({ id, docTop }) => ({ id, top: docTop - scrollTop }))
}

describe('resolveActiveSection', () => {
  it('highlights the first section before anything crosses the activation line', () => {
    expect(resolveActiveSection(measuredAt(0), viewport)).toBe('a')
  })

  it('highlights the last section that passed the header bottom plus slack', () => {
    // b 的标题滚到激活线（56 + 24 = 80）之上后切换到 b。
    expect(resolveActiveSection(measuredAt(850), viewport)).toBe('b')
    // 还差 10px 时保持前一组高亮，激活边界严格。
    expect(resolveActiveSection(measuredAt(810), viewport)).toBe('a')
  })

  it('keeps the last section active when the page is scrolled to the bottom', () => {
    expect(
      resolveActiveSection(measuredAt(1400), {
        scrollTop: 1400,
        viewportHeight: 800,
        contentHeight: 2208,
        headerOffset: 56,
      }),
    ).toBe('c')
  })

  it('highlights the first group when the content does not scroll at all', () => {
    // 内容不比视口长：不存在「滚到底」，初始停在顶部必须高亮首组，
    // 即使末组标题已在视口内、也绝不能因 nearBottom 直接点亮末组。
    const viewport = { scrollTop: 0, viewportHeight: 800, contentHeight: 800, headerOffset: 56 }
    expect(
      resolveActiveSection(
        [
          { id: 'first', top: 120 },
          { id: 'last', top: 400 },
        ],
        viewport,
      ),
    ).toBe('first')
    // 内容比视口还短同理。
    expect(
      resolveActiveSection(
        [
          { id: 'first', top: 120 },
          { id: 'last', top: 400 },
        ],
        { ...viewport, contentHeight: 500 },
      ),
    ).toBe('first')
  })

  it('keeps the top group on tiny overflow until the user actually reaches the end', () => {
    // 溢出仅 5px（小于容差 8px）：停在顶部仍是首组。
    const tiny = { scrollTop: 0, viewportHeight: 800, contentHeight: 805, headerOffset: 56 }
    expect(
      resolveActiveSection(
        [
          { id: 'first', top: 120 },
          { id: 'last', top: 500 },
        ],
        tiny,
      ),
    ).toBe('first')
    // 真正滚到末端（滚动范围小于容差）后高亮末组。
    expect(
      resolveActiveSection(
        [
          { id: 'first', top: 120 - 5 },
          { id: 'last', top: 500 - 5 },
        ],
        { ...tiny, scrollTop: 5 },
      ),
    ).toBe('last')
    // 滚了一部分（未到末端）仍保持首组。
    expect(
      resolveActiveSection(
        [
          { id: 'first', top: 120 - 2 },
          { id: 'last', top: 500 - 2 },
        ],
        { ...tiny, scrollTop: 2 },
      ),
    ).toBe('first')
  })

  it('activates the short last section only at the very bottom of a long page', () => {
    // 末组很短：滚到底时其标题仍在激活线之下（top=400 > 80），
    // 激活线判定会选倒数第二组，但已滚到末端（scrollTop ≥ maxScroll − 容差）应高亮末组。
    const sections = [
      { id: 'first', top: 120 - 1300 },
      { id: 'second', top: 900 - 1300 },
      { id: 'last', top: 1700 - 1300 },
    ]
    expect(
      resolveActiveSection(sections, {
        scrollTop: 1300,
        viewportHeight: 800,
        contentHeight: 2108,
        headerOffset: 56,
      }),
    ).toBe('last')
    // 差 9px（超出容差 8px）未到末端时，仍按激活线高亮倒数第二组。
    expect(
      resolveActiveSection(
        sections.map((section) => ({ ...section, top: section.top + 9 })),
        {
          scrollTop: 1291,
          viewportHeight: 800,
          contentHeight: 2108,
          headerOffset: 56,
        },
      ),
    ).toBe('second')
  })

  it('activates exactly at the line the click anchor lands on', () => {
    // scroll-mt 定位后标题 top = 顶栏高度 + scroll-margin 余量，应立即激活。
    const landedTop = 56 + SECTION_ACTIVATION_SLACK_PX
    expect(
      resolveActiveSection(
        [
          { id: 'first', top: landedTop },
          { id: 'second', top: 800 },
        ],
        viewport,
      ),
    ).toBe('first')
    // 差 1px 未到线时不切换，保持前一组高亮。
    expect(
      resolveActiveSection(
        [
          { id: 'first', top: -400 },
          { id: 'second', top: landedTop + 1 },
        ],
        viewport,
      ),
    ).toBe('first')
    expect(
      resolveActiveSection(
        [
          { id: 'first', top: -400 },
          { id: 'second', top: landedTop },
        ],
        viewport,
      ),
    ).toBe('second')
  })

  it('returns an empty id for no sections', () => {
    expect(resolveActiveSection([], viewport)).toBe('')
  })
})

describe('navScrollLeftFor', () => {
  it('centers the active item inside the horizontal nav container', () => {
    // 项左偏 320、宽 100，容器宽 300：居中位置 = 320 - (300 - 100) / 2 = 220。
    expect(navScrollLeftFor({ offsetLeft: 320, offsetWidth: 100 }, 300)).toBe(220)
  })

  it('clamps to the left edge when the item is near the start', () => {
    expect(navScrollLeftFor({ offsetLeft: 10, offsetWidth: 80 }, 300)).toBe(-100)
  })
})

describe('navScrollTopToKeepVisible', () => {
  it('does not scroll when the item is already fully inside the viewport', () => {
    // 项 top=40、高 32，可视范围 [10, 210)：完整落在其中，返回 null 表示不动。
    expect(navScrollTopToKeepVisible({ offsetTop: 40, offsetHeight: 32 }, 10, 200)).toBeNull()
    // 恰好贴住上下边缘也视为可见。
    expect(navScrollTopToKeepVisible({ offsetTop: 10, offsetHeight: 200 }, 10, 200)).toBeNull()
  })

  it('aligns the item to the top edge with the minimal scroll when it is above the viewport', () => {
    expect(navScrollTopToKeepVisible({ offsetTop: 30, offsetHeight: 32 }, 100, 200)).toBe(30)
  })

  it('aligns the item to the bottom edge when it is below the viewport', () => {
    // 项 top=250、高 32：底边 282 超出可视下沿 210，最小滚动 = 282 - 200 = 82。
    expect(navScrollTopToKeepVisible({ offsetTop: 250, offsetHeight: 32 }, 10, 200)).toBe(82)
  })
})
