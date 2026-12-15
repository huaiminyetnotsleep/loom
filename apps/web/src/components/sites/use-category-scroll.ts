import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import {
  navScrollLeftFor,
  navScrollTopToKeepVisible,
  preferredScrollBehavior,
  resolveActiveSection,
  type SectionPosition,
} from './category-scroll'

/** AppLayout 顶栏的高度（h-14 = 56px）；滚动监听的激活线以它为基准。 */
const HEADER_HEIGHT_PX = 56

/**
 * 分组导航的滚动高亮：页面在窗口上滚动（AppLayout 无内部滚动容器），
 * 监听窗口 scroll/resize 并按实际滚动位置解析当前分组。
 * `groupIds` 变化（筛选、数据增减）后立即重算一次。
 */
export function useCategoryScrollSpy(groupIds: readonly string[]): string {
  const [activeId, setActiveId] = useState(() => groupIds[0] ?? '')
  const frameRef = useRef(0)

  useEffect(() => {
    if (groupIds.length === 0) {
      setActiveId('')
      return
    }

    const measure = (): SectionPosition[] => {
      const positions: SectionPosition[] = []
      for (const id of groupIds) {
        const element = document.getElementById(id)
        if (element) positions.push({ id, top: element.getBoundingClientRect().top })
      }
      return positions
    }

    const update = () => {
      frameRef.current = 0
      const sections = measure()
      if (sections.length === 0) return
      setActiveId(
        resolveActiveSection(sections, {
          scrollTop: window.scrollY,
          viewportHeight: window.innerHeight,
          contentHeight: document.documentElement.scrollHeight,
          headerOffset: HEADER_HEIGHT_PX,
        }),
      )
    }

    // 一帧至多量测一次，滚动高频触发时合帧，避免布局抖动。
    const schedule = () => {
      if (frameRef.current) return
      frameRef.current = requestAnimationFrame(update)
    }

    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    update()

    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [groupIds])

  return groupIds.includes(activeId) ? activeId : (groupIds[0] ?? '')
}

/** 点击导航项：把对应分组定位到顶栏下方（scroll-margin 已计入偏移），偏好瞬时则不使用平滑滚动。 */
export function scrollSectionIntoView(id: string): void {
  const element = document.getElementById(id)
  if (!element) return
  element.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' })
}

/**
 * 横向导航跟随当前项：当前项变化时把它滚到容器可视范围中部。
 * 只对导航容器调用 scrollTo，不会反向带动页面滚动。
 */
export function useCategoryNavAutoScroll(
  activeId: string,
  containerRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const container = containerRef.current
    if (!container || !activeId) return
    let target: HTMLElement | null = null
    for (const item of Array.from(container.querySelectorAll<HTMLElement>('[data-category-id]'))) {
      if (item.dataset.categoryId === activeId) {
        target = item
        break
      }
    }
    if (!target) return
    container.scrollTo({
      left: navScrollLeftFor(target, container.clientWidth),
      behavior: preferredScrollBehavior(),
    })
  }, [activeId, containerRef])
}

/**
 * 纵向导航的可见性跟随：分类多到导航自身可滚动时，当前高亮项变化后
 * 若落在容器可视范围之外，以最小滚动量把它带到边缘内侧；已在可视
 * 范围内时不滚动。只在当前项变化时执行一次，不监听、不反向带动
 * 用户在导航内的手动滚动，也不会牵动页面滚动或抢走焦点。
 */
export function useCategoryNavKeepVisible(
  activeId: string,
  containerRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const container = containerRef.current
    if (!container || !activeId) return
    let target: HTMLElement | null = null
    for (const item of Array.from(container.querySelectorAll<HTMLElement>('[data-category-id]'))) {
      if (item.dataset.categoryId === activeId) {
        target = item
        break
      }
    }
    if (!target) return
    // offsetTop 取决于最近的定位祖先，这里改用相对矩形换算出项在容器内容坐标里的位置，
    // 不依赖容器自身的 CSS 定位方式。
    const containerTop = container.getBoundingClientRect().top
    const itemRect = target.getBoundingClientRect()
    const nextTop = navScrollTopToKeepVisible(
      {
        offsetTop: itemRect.top - containerTop + container.scrollTop,
        offsetHeight: itemRect.height,
      },
      container.scrollTop,
      container.clientHeight,
    )
    if (nextTop === null) return
    container.scrollTo({ top: nextTop, behavior: preferredScrollBehavior() })
  }, [activeId, containerRef])
}
