import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isUsableDialogOpener,
  shouldRestoreDialogFocus,
  useDetailDialogFocus,
  useDialogFocus,
} from '../use-dialog-focus'
import type { FocusCandidate } from '@/lib/focus'

/**
 * 测试环境没有真实 DOM：hook 内部用 instanceof HTMLElement 判定 opener，
 * 所以伪造元素必须是这个被 stub 成 HTMLElement 全局的类的实例才会被记录。
 * focusFirstVisible 只需要 isConnected / getClientRects / focus 这三个成员。
 */
class FakeElement implements FocusCandidate {
  isConnected: boolean
  getClientRects: () => { length: number }[]
  focus: () => void

  constructor(connected = true, visible = true) {
    this.isConnected = connected
    this.getClientRects = () => (visible ? [{ length: 1 }] : [])
    this.focus = vi.fn()
  }
}

/** 把伪造元素标成 hook 签名要求的 HTMLElement（测试夹具边界处的唯一断言）。 */
function asElement(element: FakeElement): HTMLElement {
  return element as unknown as HTMLElement
}

/** 同时伪造 HTMLElement 全局与 document：active 为当前焦点，body 恒为独立元素。 */
function stubDom(active: FakeElement | null) {
  vi.stubGlobal('HTMLElement', FakeElement)
  vi.stubGlobal('document', { activeElement: active, body: new FakeElement() })
}

function renderHook(fallback: FakeElement | null) {
  let result: ReturnType<typeof useDialogFocus> | undefined
  function Consumer() {
    result = useDialogFocus({ current: fallback === null ? null : asElement(fallback) })
    return null
  }
  renderToStaticMarkup(<Consumer />)
  if (!result) throw new Error('hook 未执行')
  return result
}

function restore(capture: ReturnType<typeof useDialogFocus>): {
  preventDefault: ReturnType<typeof vi.fn>
} {
  const event = { preventDefault: vi.fn() }
  capture.restoreFocus(event as unknown as Event)
  return event
}

function renderLayeredHook(
  layers: { detail: boolean; form: boolean; delete: boolean },
  fallback: FakeElement | null = new FakeElement(),
) {
  let result: ReturnType<typeof useDetailDialogFocus> | undefined
  function Consumer() {
    result = useDetailDialogFocus(
      { current: fallback === null ? null : asElement(fallback) },
      layers,
    )
    return null
  }
  renderToStaticMarkup(<Consumer />)
  if (!result) throw new Error('hook 未执行')
  return result
}

function closeDialog(handler: (event: Event) => void): {
  preventDefault: ReturnType<typeof vi.fn>
} {
  const event = { preventDefault: vi.fn() }
  handler(event as unknown as Event)
  return event
}

describe('isUsableDialogOpener', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('排除 body 和非 HTMLElement，只把真实页面控件当作回焦目标', () => {
    const body = new FakeElement()
    vi.stubGlobal('HTMLElement', FakeElement)
    vi.stubGlobal('document', { body })

    expect(isUsableDialogOpener(new FakeElement())).toBe(true)
    expect(isUsableDialogOpener(body)).toBe(false)
    expect(isUsableDialogOpener(null)).toBe(false)
    expect(isUsableDialogOpener({ focus() {} })).toBe(false)
  })
})

/** 模拟行/卡片 anchor：可按自身匹配或在其内部查找详情入口。 */
function fakeAnchor(opener: FakeElement | null, selfMatches = false): Element {
  return Object.assign(new FakeElement(), {
    matches: (selector: string) => selfMatches && selector === '[data-dialog-opener]',
    querySelector: (selector: string) =>
      !selfMatches && selector === '[data-dialog-opener]' ? opener : null,
  }) as unknown as Element
}

describe('shouldRestoreDialogFocus', () => {
  it('其他弹窗还开着时不归还焦点，只处理即将全部关闭的弹窗', () => {
    expect(shouldRestoreDialogFocus({ detail: false, form: false, delete: false }, 'detail')).toBe(
      true,
    )
    expect(shouldRestoreDialogFocus({ detail: false, form: true, delete: false }, 'form')).toBe(
      true,
    )
    // 详情转编辑：详情抽屉的关闭回调不能抢走编辑表单的焦点。
    expect(shouldRestoreDialogFocus({ detail: false, form: true, delete: false }, 'detail')).toBe(
      false,
    )
    // 详情转删除同理。
    expect(shouldRestoreDialogFocus({ detail: false, form: false, delete: true }, 'detail')).toBe(
      false,
    )
    expect(shouldRestoreDialogFocus({ detail: true, form: false, delete: true }, 'form')).toBe(
      false,
    )
  })

  it('交棒后的迟到关闭或抽屉重新打开都抑制回焦', () => {
    expect(
      shouldRestoreDialogFocus({ detail: false, form: false, delete: false }, 'detail', {
        handedOff: true,
      }),
    ).toBe(false)
    expect(
      shouldRestoreDialogFocus({ detail: true, form: false, delete: false }, 'detail', {
        reopened: true,
      }),
    ).toBe(false)
  })
})

describe('useDialogFocus', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('captureOpener 记下当前焦点，restoreFocus 归还焦点并接管关闭行为', () => {
    const opener = new FakeElement()
    stubDom(opener)
    const capture = renderHook(new FakeElement())

    capture.captureOpener()
    const event = restore(capture)

    expect(opener.focus).toHaveBeenCalledTimes(1)
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('焦点在 body 或非控件上时不记 opener，restoreFocus 退回兜底控件', () => {
    stubDom(null)
    const fallback = new FakeElement()
    const capture = renderHook(fallback)

    capture.captureOpener()
    const event = restore(capture)

    expect(fallback.focus).toHaveBeenCalledTimes(1)
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('opener 已随列表刷新断开时退回兜底控件', () => {
    const disconnectedOpener = new FakeElement(false)
    stubDom(disconnectedOpener)
    const fallback = new FakeElement()
    const capture = renderHook(fallback)

    capture.captureOpener()
    restore(capture)

    expect(disconnectedOpener.focus).not.toHaveBeenCalled()
    expect(fallback.focus).toHaveBeenCalledTimes(1)
  })

  it('opener 跨断点隐藏（没有布局框）时跳过并退回兜底控件', () => {
    const hiddenOpener = new FakeElement(true, false)
    stubDom(hiddenOpener)
    const fallback = new FakeElement()
    const capture = renderHook(fallback)

    capture.captureOpener()
    restore(capture)

    expect(hiddenOpener.focus).not.toHaveBeenCalled()
    expect(fallback.focus).toHaveBeenCalledTimes(1)
  })

  it('opener 可用时不再动兜底控件；两处都不可用时只接管关闭行为', () => {
    const opener = new FakeElement()
    stubDom(opener)
    const fallback = new FakeElement()
    const capture = renderHook(fallback)

    capture.captureOpener()
    restore(capture)

    expect(opener.focus).toHaveBeenCalledTimes(1)
    expect(fallback.focus).not.toHaveBeenCalled()

    // 没有任何可聚焦控件时也不报错，preventDefault 仍要调用，避免 Radix 把焦点丢给 body。
    stubDom(null)
    const empty = renderHook(null)
    empty.captureOpener()
    const emptyEvent = restore(empty)

    expect(emptyEvent.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('captureOpener 从打开详情的行或卡片解析详情入口，body 焦点也能回同一行', () => {
    const body = new FakeElement()
    const rowOpener = new FakeElement()
    vi.stubGlobal('HTMLElement', FakeElement)
    vi.stubGlobal('document', { activeElement: body, body })
    const fallback = new FakeElement()
    const capture = renderHook(fallback)

    capture.captureOpener(fakeAnchor(rowOpener))
    restore(capture)

    expect(rowOpener.focus).toHaveBeenCalledTimes(1)
    expect(fallback.focus).not.toHaveBeenCalled()
  })

  it('anchor 自身就是详情按钮时直接作为回焦入口', () => {
    const body = new FakeElement()
    const button = Object.assign(new FakeElement(), {
      matches: (selector: string) => selector === '[data-dialog-opener]',
      querySelector: () => null,
    })
    vi.stubGlobal('HTMLElement', FakeElement)
    vi.stubGlobal('document', { activeElement: body, body })
    const capture = renderHook(new FakeElement())

    capture.captureOpener(button as unknown as Element)
    restore(capture)

    expect(button.focus).toHaveBeenCalledTimes(1)
  })

  it('anchor 里没有详情入口时仍按当前焦点决定 opener', () => {
    const activeControl = new FakeElement()
    stubDom(activeControl)
    const capture = renderHook(new FakeElement())

    capture.captureOpener(fakeAnchor(null))
    restore(capture)

    expect(activeControl.focus).toHaveBeenCalledTimes(1)
  })
})

describe('useDetailDialogFocus', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('详情关闭时归还列表入口，交棒给表单时抽屉不抢焦点且表单关闭后回到原入口', () => {
    const opener = new FakeElement()
    stubDom(opener)
    const hook = renderLayeredHook({ detail: false, form: true, delete: false })
    hook.captureOpener()

    const drawerEvent = closeDialog(hook.closeFocusHandler('detail'))
    expect(opener.focus).not.toHaveBeenCalled()
    expect(drawerEvent.preventDefault).toHaveBeenCalledTimes(1)

    const formEvent = closeDialog(hook.closeFocusHandler('form'))
    expect(opener.focus).toHaveBeenCalledTimes(1)
    expect(formEvent.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('交棒后的迟到回调只拦截一次，重新打开详情会清掉交棒标记', () => {
    const opener = new FakeElement()
    stubDom(opener)
    const hook = renderLayeredHook({ detail: false, form: false, delete: false })
    hook.captureOpener()

    hook.handOffDetail()
    const late = closeDialog(hook.closeFocusHandler('detail'))
    expect(opener.focus).not.toHaveBeenCalled()
    expect(late.preventDefault).toHaveBeenCalledTimes(1)

    // 标记已被那一次迟到回调消费，下一次正常关闭照常归还焦点。
    closeDialog(hook.closeFocusHandler('detail'))
    expect(opener.focus).toHaveBeenCalledTimes(1)

    hook.handOffDetail()
    hook.resetDetailHandoff()
    closeDialog(hook.closeFocusHandler('detail'))
    expect(opener.focus).toHaveBeenCalledTimes(2)
  })

  it('抽屉还没退出完就被重新打开时，迟到的关闭回调不抢新抽屉的焦点', () => {
    const opener = new FakeElement()
    stubDom(opener)
    const hook = renderLayeredHook({ detail: true, form: false, delete: false })
    hook.captureOpener()

    const late = closeDialog(hook.closeFocusHandler('detail'))
    expect(opener.focus).not.toHaveBeenCalled()
    expect(late.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('详情因邮箱筛选关闭时把回焦改到常驻筛选按钮，不拉回原列表行且只改向一次', () => {
    const opener = new FakeElement()
    const filterButton = new FakeElement()
    stubDom(opener)
    const hook = renderLayeredHook({ detail: false, form: false, delete: false })
    hook.captureOpener()

    hook.redirectDetailFocus({ current: asElement(filterButton) })
    const redirected = closeDialog(hook.closeFocusHandler('detail'))

    expect(redirected.preventDefault).toHaveBeenCalledTimes(1)
    expect(filterButton.focus).toHaveBeenCalledTimes(1)
    expect(opener.focus).not.toHaveBeenCalled()

    // 改向只作用于登记后的那一次详情关闭，之后正常关闭仍回到原始列表入口。
    closeDialog(hook.closeFocusHandler('detail'))
    expect(opener.focus).toHaveBeenCalledTimes(1)
    expect(filterButton.focus).toHaveBeenCalledTimes(1)
  })

  it('改向目标不可见时退回兜底控件，交棒或重开详情会清掉待改向标记', () => {
    const opener = new FakeElement()
    const hiddenFilter = new FakeElement(true, false)
    const fallback = new FakeElement()
    stubDom(opener)
    const hook = renderLayeredHook({ detail: false, form: false, delete: false }, fallback)
    hook.captureOpener()

    hook.redirectDetailFocus({ current: asElement(hiddenFilter) })
    closeDialog(hook.closeFocusHandler('detail'))
    expect(hiddenFilter.focus).not.toHaveBeenCalled()
    expect(fallback.focus).toHaveBeenCalledTimes(1)

    // 交棒给下一层弹窗时改向标记被清掉，不能抢下一层的焦点。
    hook.redirectDetailFocus({ current: asElement(hiddenFilter) })
    hook.handOffDetail()
    closeDialog(hook.closeFocusHandler('detail'))
    expect(fallback.focus).toHaveBeenCalledTimes(1)

    // 重新打开详情也会清掉上一轮的改向标记，随后正常关闭回到 opener。
    hook.redirectDetailFocus({ current: asElement(hiddenFilter) })
    hook.resetDetailHandoff()
    closeDialog(hook.closeFocusHandler('detail'))
    expect(opener.focus).toHaveBeenCalledTimes(1)
    expect(fallback.focus).toHaveBeenCalledTimes(1)
  })
})
