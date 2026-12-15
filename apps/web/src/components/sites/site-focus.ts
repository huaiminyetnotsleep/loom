/** 断点变化后判断是否需要把焦点兜底到始终可见的新建按钮所需的条件。 */
export interface LayoutFocusState {
  /** 断点变化后焦点是否已掉到 body（或不存在）。 */
  focusLost: boolean
  /** 是否有弹窗打开；弹窗自己的焦点管理优先。 */
  dialogOpen: boolean
  /** 断点变化前页面内最后聚焦的元素；null 表示此前没有聚焦过页面内控件。 */
  lastFocused: { isConnected: boolean } | null
}

/**
 * 只有原聚焦控件确实随列表或视图切换组消失（节点已断开）、焦点因此掉回 body，
 * 且没有弹窗打开时，才需要把焦点移到新建按钮；
 * 初始加载、本来就在 body、焦点仍在其它控件或弹窗内时都不抢焦点。
 */
export function shouldRestoreLayoutFocus({
  focusLost,
  dialogOpen,
  lastFocused,
}: LayoutFocusState): boolean {
  if (!focusLost || dialogOpen) return false
  return lastFocused !== null && !lastFocused.isConnected
}

/** 对话框关闭后的回焦目标：body 不是有效控件，不能把它记成 opener。 */
export function isUsableDialogOpener(activeElement: unknown): activeElement is HTMLElement {
  return (
    typeof HTMLElement !== 'undefined' &&
    activeElement instanceof HTMLElement &&
    activeElement !== document.body
  )
}

/**
 * 取消常用后是否需要把焦点移到同站点仍存留的星标：只有原星标真的随常用分组卡片
 * 卸载（节点已断开）、焦点因此掉回 body 时才恢复；星标仍挂载（普通卡片、表格行）、
 * 焦点已在其它控件上时都不抢焦点。document 不存在（测试环境）时按保守结论处理。
 */
export function shouldRestoreFavoriteStarFocus(
  recorded: { isConnected: boolean },
  activeElement: Element | null,
): boolean {
  if (recorded.isConnected) return false
  if (activeElement === null) return true
  return typeof document !== 'undefined' && activeElement === document.body
}
