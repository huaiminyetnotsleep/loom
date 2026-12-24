import type { ReactNode } from 'react'
import { CARD_LIST_GRID_CLASS } from './card-list-grid'

/** 骨架卡片外框：与真实域名、账号卡片一致（rounded-2xl、ring 描边、shadow-xs）。 */
export const CARD_SKELETON_SHELL_CLASS =
  'min-w-0 overflow-hidden rounded-2xl bg-card shadow-xs ring-1 ring-foreground/10'

/** 骨架卡片正文区内边距：与真实域名、账号卡片一致。 */
export const CARD_SKELETON_BODY_CLASS = 'min-w-0 px-4 pt-3.5 pb-3'

/** 骨架卡片底部操作行：与真实域名、账号卡片一致的顶边线、底色与内边距。 */
export const CARD_SKELETON_FOOTER_CLASS =
  'flex items-center border-t border-border/60 bg-muted/20 px-2 py-1'

export interface CardSkeletonGridProps {
  /** 每张占位卡片的 data-slot 标记。 */
  cardSlot: string
  /** 占位卡片数量；默认 6，覆盖窄屏单列与 md 两列布局的一屏。 */
  count?: number
  /** 单张占位卡片的内容；外层状态语义、网格、列表项与卡片外框由本组件统一提供。 */
  children: ReactNode
}

/**
 * 窄屏卡片列表加载骨架的公共框架：根节点给读屏「加载中…」，占位网格与真实
 * 卡片列表同款（md 起两列），占位内容整体对读屏隐藏。
 */
export function CardSkeletonGrid({ cardSlot, count = 6, children }: CardSkeletonGridProps) {
  return (
    <div role="status" aria-busy="true" className="min-w-0">
      <p className="sr-only">加载中…</p>
      <ul aria-hidden="true" className={CARD_LIST_GRID_CLASS}>
        {Array.from({ length: count }, (_, index) => (
          <li key={index} data-slot={cardSlot} className="min-w-0">
            <div className={CARD_SKELETON_SHELL_CLASS}>{children}</div>
          </li>
        ))}
      </ul>
    </div>
  )
}
