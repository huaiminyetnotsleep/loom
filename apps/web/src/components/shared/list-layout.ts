/**
 * 列表页表格视图「限高内滚、内容收边」的共享类名与判定。
 *
 * 类名都带 `lg:` 前缀，只在桌面表格视图生效；高度由 AppLayout 根元素上定义的
 * `--loom-header-height`（header 内容高 3.5rem，含 1px 底边线的流高度派生为
 * `--loom-header-flow`）与 `--loom-content-padding`
 * （内容区 md 及以上的上下内边距各 1.5rem）计算，两处尺寸在外壳单点定义，
 * 这里只引用不重复写值。
 */

/**
 * 页面根元素用：lg 及以上变成纵向 flex，高度等于「视口高度 − header 文档流高度
 * − 内容区上下内边距」。header 在 AppLayout 里自带 1px 底边线，流高度由
 * `--loom-header-flow`（= `--loom-header-height` + 1px）单点派生；内容容器在 md
 * 及以上上下各有 1.5rem 内边距，因此内容内边距要减两次，页面自身才不出现文档滚动条。
 */
export const TABLE_FILL_PAGE_CLASS =
  'lg:flex lg:flex-col lg:h-[calc(100dvh_-_var(--loom-header-flow)_-_var(--loom-content-padding)_*_2)]'

/**
 * 内容容器（工具栏下、分页栏所在的动画容器）用：占满页面剩余高度并允许收缩。
 * `min-h-40` 是最小高度兜底：窗口特别矮时内容区不再继续压缩，
 * 页面退回到可以整体滚动，而不是表格被压没。
 */
export const TABLE_FILL_BODY_CLASS = 'lg:flex lg:flex-1 lg:flex-col lg:min-h-40'

/**
 * 放表格的那一层用：横向 flex 让表格框架撑满宽度，自身不放大（flex-grow: 0）
 * 而按内容取自然高度——短表在最后一行收边，分页紧跟表格；内容超过内容容器的
 * 可用高度时再靠 flex-shrink 收缩（`min-h-0` 允许收缩），把高度交给表格框架
 * 内部滚动。不能加 `lg:flex-1`，否则一行数据也会把表格槽位和边框撑满视口。
 */
export const TABLE_FILL_SLOT_CLASS = 'lg:flex lg:min-h-0'

/**
 * 表头单元格用：吸顶、不透明背景、底边线画在单元格的 `::after` 伪元素上——
 * 表格是折叠边框模式（Tailwind preflight 的 `border-collapse: collapse`），
 * 边框统一画在表格网格线上，不会跟着吸顶的单元格走；伪元素以 `position: sticky`
 * 的单元格为定位基准，会跟着表头一起留在原地。表头行另在 `TableHeader` 上
 * 用 `[&_tr]:border-b-0` 关掉折叠边框，任何状态下都只有伪元素这一条线。
 */
export const TABLE_STICKY_HEAD_CLASS =
  "sticky top-0 z-10 bg-background after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border after:content-['']"

/**
 * 桌面表格右侧固定「操作」列（仅 lg 及以上）。表头在吸顶类基础上固定到右侧，
 * 沿用 z-10；列体同样固定到右侧并用 z-[1]，始终低于表头，纵向滚动时不会盖住表头。
 * 列体背景必须完全不透明：默认页面背景色，选中行用与行一致的 muted，悬停或
 * 行菜单展开时用与 `bg-muted/50` 盖在背景上等价的 sRGB 合成色（纯色、无透明度），
 * 滚动到下面的中间列内容不会透出来；因此数据行 tr 需带 `group/row`。
 * 单元格本身也画一条底边线在 ::after 上：表格折叠边框模式下，行上的 border-b
 * 会被不透明、层级更高的固定单元格盖住，做法与表头一致；最后一行不画，
 * 与 `TableBody` 的 `[&_tr:last-child]:border-0` 对应。
 * 左侧不额外画纵向分割线，保持表格通透简洁。
 * 数据行 tr 带 `transition-colors`，固定单元格在 lg 及以上加同样的颜色过渡，
 * 悬停/展开时背景与行一起渐变。
 * 外侧滚动容器需配合同宽度的 `scroll-padding-right`，避免 Tab 滚动时控件停在固定列下面。
 */
const TABLE_STICKY_ACTIONS_PIN_CLASS = 'lg:right-0'

const TABLE_STICKY_ACTIONS_CELL_AFTER_CLASS =
  "lg:after:pointer-events-none lg:after:absolute lg:after:inset-x-0 lg:after:bottom-0 lg:after:h-px lg:after:bg-border lg:after:content-[''] lg:group-last/row:after:hidden"

const TABLE_STICKY_ACTIONS_CELL_CLASS = `lg:sticky lg:z-[1] lg:bg-background lg:transition-colors ${TABLE_STICKY_ACTIONS_PIN_CLASS} ${TABLE_STICKY_ACTIONS_CELL_AFTER_CLASS} lg:group-hover/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))] lg:group-has-aria-expanded/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))] lg:group-data-[state=selected]/row:bg-muted`

/**
 * 操作列宽度按行内按钮数固定（含单元格左右内边距各 0.5rem）：
 * 两个按钮（编辑、更多）28×2 + 间距 4 + 16 = 76px；
 * 三个按钮（以此新建、编辑、删除）28×3 + 间距 4×2 + 16 = 108px。
 * 表头与列体共用同一个宽度类，空态或内容变化时列宽不跳动；
 * 外框的右侧滚动留白取同宽，Tab 滚动到中间列控件时不会停在固定列下面被盖住。
 */
const TABLE_STICKY_ACTIONS_SIZES = {
  twoActions: { widthClass: 'lg:w-[76px]', scrollPaddingRightClass: 'lg:scroll-pr-[76px]' },
  threeActions: { widthClass: 'lg:w-[108px]', scrollPaddingRightClass: 'lg:scroll-pr-[108px]' },
} as const

export type TableStickyActionsSize = keyof typeof TABLE_STICKY_ACTIONS_SIZES

/** 固定操作列表头：吸顶 + 右侧固定 + 同一宽度（lg 及以上）。 */
export function tableStickyActionsHeadClass(size: TableStickyActionsSize): string {
  return `${TABLE_STICKY_HEAD_CLASS} ${TABLE_STICKY_ACTIONS_PIN_CLASS} ${TABLE_STICKY_ACTIONS_SIZES[size].widthClass}`
}

/** 固定操作列列体：右侧固定、完全不透明 + 同一宽度（lg 及以上）。 */
export function tableStickyActionsCellClass(size: TableStickyActionsSize): string {
  return `${TABLE_STICKY_ACTIONS_CELL_CLASS} ${TABLE_STICKY_ACTIONS_SIZES[size].widthClass}`
}

/** 表格外框（滚动容器）右侧滚动留白：与固定操作列等宽（lg 及以上）。 */
export function tableStickyActionsScrollPaddingClass(size: TableStickyActionsSize): string {
  return TABLE_STICKY_ACTIONS_SIZES[size].scrollPaddingRightClass
}

/** 表格视图填满视口的判定：桌面表格视图、不在错误态，且加载中或有数据。 */
export function tableFillsViewport(input: {
  isError: boolean
  loading: boolean
  total: number | undefined
  tableView: boolean
}): boolean {
  return input.tableView && !input.isError && (input.loading || (input.total ?? 0) > 0)
}

/**
 * 表格行内悬停/聚焦时显现的辅助控件（行内复制按钮等）：静止时隐藏以降低视觉噪声，
 * 保留键盘焦点与触屏可见；行元素需带 `group/row`。
 */
export const TABLE_ROW_REVEAL_CLASS =
  'transition-opacity duration-150 [@media(hover:hover)]:opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100'

/**
 * 表格行内 ghost 操作按钮的颜色基串：静止时淡显（50% 的 muted 前景），悬停所在行变实、
 * 直接悬停/聚焦加重；行元素需带 `group/row`。destructive 变体用 `cn` 在基串上
 * 把 hover/focus 的颜色类换成对应 destructive 类，其余部分保持一致。
 */
export const TABLE_ROW_ACTION_CLASS =
  'text-muted-foreground/50 transition-colors group-hover/row:text-muted-foreground hover:text-foreground focus-visible:text-foreground'

/** 表格空值占位「—」的文字样式：不可选中、低对比度，避免被当作内容复制或喧宾夺主。 */
export const TABLE_EMPTY_VALUE_CLASS = 'select-none text-muted-foreground/30'
