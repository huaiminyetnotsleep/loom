import { useEffect, useLayoutEffect } from 'react'

/** 浏览器里在绘制前执行布局副作用；服务端渲染退回 useEffect 以避免警告。 */
export const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect
