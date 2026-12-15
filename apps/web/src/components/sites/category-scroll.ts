/** 分组标题的 scroll-margin：顶栏 3.5rem（56px）+ 约 20px 呼吸空间。 */
export const SECTION_SCROLL_MARGIN_CLASS = 'scroll-mt-[4.75rem]'

/** 判断分组是否已越过激活线时，在顶栏高度之上追加的余量（px）。 */
export const SECTION_ACTIVATION_SLACK_PX = 24

/** 距页面底部多少像素内视为「已滚到底」，此时末组即使很短也保持高亮。 */
export const SECTION_BOTTOM_THRESHOLD_PX = 8

/** 页面分组标题在文档流中的位置：id 与相对视口顶部的距离。 */
export interface SectionPosition {
  id: string
  top: number
}

/** 计算激活状态所需的视口量测值。 */
export interface ScrollSpyViewport {
  scrollTop: number
  viewportHeight: number
  contentHeight: number
  /** 激活线相对视口顶部的偏移，取顶栏高度。 */
  headerOffset: number
}

/**
 * 依据分组标题的视口位置决定当前高亮：页面有滚动余地且已滚到末端时取末组
 * （末组较短也能到达），否则取最后一个越过「顶栏下沿 + 余量」的分组，
 * 全部未越过时取第一组。`sections` 需按文档顺序传入。
 */
export function resolveActiveSection(
  sections: readonly SectionPosition[],
  viewport: ScrollSpyViewport,
): string {
  if (sections.length === 0) return ''
  // 内容不比视口长（maxScroll ≤ 0）时不存在「滚到底」，顶部优先首组；
  // 溢出不超过容差时必须真正滚到末端（scrollTop ≥ maxScroll）才高亮末组，
  // 避免初始停在顶部就因 nearBottom 直接点亮最后一组。
  const maxScroll = viewport.contentHeight - viewport.viewportHeight
  const nearBottom =
    maxScroll > 0 &&
    viewport.scrollTop >=
      (maxScroll > SECTION_BOTTOM_THRESHOLD_PX
        ? maxScroll - SECTION_BOTTOM_THRESHOLD_PX
        : maxScroll)
  if (nearBottom) return sections[sections.length - 1].id

  const activationLine = viewport.headerOffset + SECTION_ACTIVATION_SLACK_PX
  let active = sections[0].id
  for (const section of sections) {
    if (section.top <= activationLine) active = section.id
    else break
  }
  return active
}

/** 把横向导航容器滚动到让指定项居中所需的 left 值；只滚动容器自身，不牵动页面。 */
export function navScrollLeftFor(
  item: { offsetLeft: number; offsetWidth: number },
  containerWidth: number,
): number {
  return item.offsetLeft - (containerWidth - item.offsetWidth) / 2
}

/**
 * 计算让纵向导航项在容器内保持可见所需的最小 scrollTop：项已完整落在
 * 可视范围 [scrollTop, scrollTop + viewportHeight) 内时返回 null（不滚动）；
 * 高于可视区顶部时贴顶对齐，低于可视区底部时贴底对齐。只滚容器自身。
 */
export function navScrollTopToKeepVisible(
  item: { offsetTop: number; offsetHeight: number },
  scrollTop: number,
  viewportHeight: number,
): number | null {
  if (item.offsetTop < scrollTop) return item.offsetTop
  if (item.offsetTop + item.offsetHeight > scrollTop + viewportHeight) {
    return item.offsetTop + item.offsetHeight - viewportHeight
  }
  return null
}

/** 尊重减少动态效果偏好：开启该偏好时定位改为瞬时完成。 */
export function preferredScrollBehavior(): ScrollBehavior {
  if (typeof window.matchMedia !== 'function') return 'smooth'
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}
