import { useRef, useState } from 'react'

/**
 * 进行中请求的 id 集合：state 驱动渲染（对应控件显示为不可用），ref 供同一
 * 事件循环内的同步拦截。同一时刻的两次触发都发生在重新渲染之前，只看 state 拦不住；
 * ref 的 Set 原地增删即时生效。
 */
export function usePendingIds() {
  const [ids, setIds] = useState<ReadonlySet<number>>(() => new Set())
  const idsRef = useRef<Set<number>>(new Set())

  /** 标记进入进行中；同一 id 已在进行中时返回 false 且不重复添加，否则返回 true。 */
  const begin = (id: number) => {
    if (idsRef.current.has(id)) return false
    idsRef.current.add(id)
    setIds((previous) => new Set(previous).add(id))
    return true
  }

  /** 标记进入进行中；同一 id 重复调用无害（Set 语义），调用方应先自行判重。 */
  const acquire = (id: number) => {
    idsRef.current.add(id)
    setIds((previous) => new Set(previous).add(id))
  }

  /** 标记进行中结束；成功与失败都要调用，缺一次该 id 就永久不可操作。 */
  const release = (id: number) => {
    idsRef.current.delete(id)
    setIds((previous) => {
      const next = new Set(previous)
      next.delete(id)
      return next
    })
  }

  return { ids, idsRef, begin, acquire, release }
}
