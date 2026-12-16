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

/** 表格视图填满视口的判定：桌面表格视图、不在错误态，且加载中或有数据。 */
export function tableFillsViewport(input: {
  isError: boolean
  loading: boolean
  total: number | undefined
  tableView: boolean
}): boolean {
  return input.tableView && !input.isError && (input.loading || (input.total ?? 0) > 0)
}
