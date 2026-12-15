import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isUsableDialogOpener,
  shouldRestoreFavoriteStarFocus,
  shouldRestoreLayoutFocus,
} from '../site-focus'

const disconnected = { isConnected: false }
const connected = { isConnected: true }

describe('shouldRestoreLayoutFocus', () => {
  it('断点卸载原聚焦控件且焦点掉回 body 时回退到新建按钮', () => {
    expect(
      shouldRestoreLayoutFocus({
        focusLost: true,
        dialogOpen: false,
        lastFocused: disconnected,
      }),
    ).toBe(true)
  })

  it('焦点仍在其它控件上时不抢焦点', () => {
    expect(
      shouldRestoreLayoutFocus({
        focusLost: false,
        dialogOpen: false,
        lastFocused: disconnected,
      }),
    ).toBe(false)
  })

  it('初始加载或本来就在 body、从未聚焦过页面内控件时不抢焦点', () => {
    expect(
      shouldRestoreLayoutFocus({
        focusLost: true,
        dialogOpen: false,
        lastFocused: null,
      }),
    ).toBe(false)
  })

  it('原聚焦控件仍连接（如桌面卡片缩窄后仍是卡片）时不抢焦点', () => {
    expect(
      shouldRestoreLayoutFocus({
        focusLost: true,
        dialogOpen: false,
        lastFocused: connected,
      }),
    ).toBe(false)
  })

  it('弹窗打开时不抢焦点', () => {
    expect(
      shouldRestoreLayoutFocus({
        focusLost: true,
        dialogOpen: true,
        lastFocused: disconnected,
      }),
    ).toBe(false)
  })
})

describe('isUsableDialogOpener', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('排除 body 和非 HTMLElement，只把真实页面控件当作回焦目标', () => {
    class FakeHTMLElement {}
    const body = new FakeHTMLElement()
    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    vi.stubGlobal('document', { body })

    expect(isUsableDialogOpener(new FakeHTMLElement())).toBe(true)
    expect(isUsableDialogOpener(body)).toBe(false)
    expect(isUsableDialogOpener(null)).toBe(false)
    expect(isUsableDialogOpener({ focus() {} })).toBe(false)
  })
})

describe('shouldRestoreFavoriteStarFocus', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('取消常用使原星标卸载且焦点掉回 body 时恢复焦点', () => {
    const body = { tag: 'body' } as unknown as Element
    vi.stubGlobal('document', { body })
    expect(shouldRestoreFavoriteStarFocus(disconnected, body)).toBe(true)
    expect(shouldRestoreFavoriteStarFocus(disconnected, null)).toBe(true)
  })

  it('星标仍挂载（普通卡片、表格行）时不移动焦点', () => {
    const body = { tag: 'body' } as unknown as Element
    vi.stubGlobal('document', { body })
    expect(shouldRestoreFavoriteStarFocus(connected, body)).toBe(false)
  })

  it('焦点已在其它控件上时不抢焦点', () => {
    vi.stubGlobal('document', { body: { tag: 'body' } as unknown as Element })
    const other = { isConnected: true } as unknown as Element
    expect(shouldRestoreFavoriteStarFocus(disconnected, other)).toBe(false)
  })
})
