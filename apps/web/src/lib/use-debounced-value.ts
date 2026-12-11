import { useEffect, useState } from 'react'

/**
 * 返回去首尾空格后的防抖值；空字符串立即生效（清空输入时不等待）。
 * 同时返回 setter，供调用方在重置表单时立刻更新预览。
 */
export function useDebouncedValue(value: string, delay: number) {
  const [debounced, setDebounced] = useState(() => value.trim())

  useEffect(() => {
    const trimmed = value.trim()
    if (trimmed === '') {
      setDebounced('')
      return
    }
    const timer = setTimeout(() => setDebounced(trimmed), delay)
    return () => clearTimeout(timer)
  }, [value, delay])

  return [debounced, setDebounced] as const
}
