import { useRef } from 'react'
import type { RefObject } from 'react'
import { focusFirstVisible } from '@/lib/focus'

/** 列表行/卡片里打开详情的入口标记，供回焦时找回同一行/卡片的有效入口。 */
const DIALOG_OPENER_SELECTOR = '[data-dialog-opener]'

/** 对话框关闭后的回焦目标：body 不是有效控件，不能把它记成 opener。 */
export function isUsableDialogOpener(activeElement: unknown): activeElement is HTMLElement {
  return (
    typeof HTMLElement !== 'undefined' &&
    activeElement instanceof HTMLElement &&
    activeElement !== document.body
  )
}

/** 从触发详情的行/卡片里找可聚焦的详情入口；找不到返回 null。 */
function findDialogOpener(anchor: Element | null | undefined): HTMLElement | null {
  if (!anchor) return null
  const candidate = anchor.matches(DIALOG_OPENER_SELECTOR)
    ? anchor
    : anchor.querySelector(DIALOG_OPENER_SELECTOR)
  return isUsableDialogOpener(candidate) ? candidate : null
}

export interface DialogCloseFocusOptions {
  /** 本层关闭是因为交棒给下一层弹窗：只拦截关闭回调，不归还焦点。 */
  handedOff?: boolean
  /** 抽屉还没退出完就被重新打开：迟到的关闭回调不能抢新抽屉的焦点。 */
  reopened?: boolean
}

/**
 * 多层弹窗共用同一套关闭回焦时，只有没有别的弹窗还开着才归还焦点，
 * 避免正在退出的抽屉把焦点从下一层弹窗抢走。
 */
export function shouldRestoreDialogFocus(
  openDialogs: Readonly<Record<string, boolean>>,
  ownDialog: string,
  { handedOff = false, reopened = false }: DialogCloseFocusOptions = {},
): boolean {
  if (handedOff || reopened) return false
  return !Object.entries(openDialogs).some(([dialog, open]) => dialog !== ownDialog && open)
}

/**
 * 状态驱动的对话框没有 DialogTrigger，Radix 关闭后不会自动恢复焦点：
 * 打开前用 captureOpener 记下当前焦点元素，关闭时用 restoreFocus 归还；
 * 原控件随行删除、列表刷新或断点切换消失时退回始终可见的兜底控件（通常是新建按钮）。
 * 列表页的新建、编辑、删除、详情等对话框共用这一套记录/恢复机制。
 */
export type DetailDialogLayer = 'detail' | 'form' | 'delete'

export type DetailDialogLayers = Readonly<Record<DetailDialogLayer, boolean>>

export function useDialogFocus(fallbackFocusRef: RefObject<HTMLElement | null>) {
  const openerRef = useRef<HTMLElement | null>(null)

  /**
   * anchor 是打开详情的行或卡片：点击行空白处/卡片主体时焦点可能落在 body，
   * 此时从同一行/卡片里解析详情入口，关闭后仍能回到原位置。
   */
  const captureOpener = (anchor?: Element | null) => {
    const activeElement = document.activeElement
    openerRef.current =
      findDialogOpener(anchor) ?? (isUsableDialogOpener(activeElement) ? activeElement : null)
  }

  const restoreFocus = (event: Event) => {
    event.preventDefault()
    focusFirstVisible(openerRef.current, fallbackFocusRef.current)
  }

  return { captureOpener, restoreFocus }
}

/**
 * 账号/域名列表页「详情抽屉 + 编辑/新建表单 + 删除确认」三层弹窗的焦点协作：
 * 记录各层逻辑打开状态，详情交棒给下一层或抽屉尚未退出就被重新打开时抑制迟到的回焦，
 * 其余关闭只在没有别的弹窗开着时归还原始列表入口（断开或隐藏时由 restoreFocus 退回新建按钮）。
 * 详情因点击邮箱筛选等动作关闭时，可用 redirectDetailFocus 把这一次关闭的回焦改到常驻控件；
 * 改向只在 Radix 关闭回调里解析并聚焦，避免在焦点陷阱解除前抢焦点或被迟到的回焦拉回行。
 */
export function useDetailDialogFocus(
  fallbackFocusRef: RefObject<HTMLElement | null>,
  layers: DetailDialogLayers,
) {
  const { captureOpener, restoreFocus } = useDialogFocus(fallbackFocusRef)
  const openDialogsRef = useRef(layers)
  openDialogsRef.current = layers
  const handedOffRef = useRef(false)
  const detailRedirectRef = useRef<RefObject<HTMLElement | null> | null>(null)

  /** 详情抽屉交棒给编辑表单、以此新建或删除确认前调用。 */
  const handOffDetail = () => {
    handedOffRef.current = true
    detailRedirectRef.current = null
  }

  /** 重新打开详情抽屉时清掉上一轮交棒与改向标记。 */
  const resetDetailHandoff = () => {
    handedOffRef.current = false
    detailRedirectRef.current = null
  }

  /** 详情关闭后的回焦改到 target；在关闭回调执行时再读取 target.current。 */
  const redirectDetailFocus = (target: RefObject<HTMLElement | null>) => {
    detailRedirectRef.current = target
  }

  const closeFocusHandler = (ownDialog: DetailDialogLayer) => (event: Event) => {
    const isDetail = ownDialog === 'detail'
    const handedOff = isDetail && handedOffRef.current
    if (handedOff) handedOffRef.current = false
    const redirect = isDetail ? detailRedirectRef.current : null
    if (isDetail) detailRedirectRef.current = null
    const restore = shouldRestoreDialogFocus(openDialogsRef.current, ownDialog, {
      handedOff,
      reopened: isDetail && openDialogsRef.current.detail,
    })
    if (!restore) {
      event.preventDefault()
      return
    }
    if (redirect) {
      event.preventDefault()
      focusFirstVisible(redirect.current, fallbackFocusRef.current)
      return
    }
    restoreFocus(event)
  }

  return {
    captureOpener,
    closeFocusHandler,
    handOffDetail,
    resetDetailHandoff,
    redirectDetailFocus,
  }
}
