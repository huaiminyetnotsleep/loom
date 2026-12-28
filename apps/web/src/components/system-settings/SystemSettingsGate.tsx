import { useEffect, useState, type ReactNode } from 'react'
import { useGlobalLoading } from '@/stores/loading'
import { useSystemSettingsQuery } from './use-system-settings'

/**
 * 受保护页面的系统设置门控：
 * - 首次读取期间用现有全局实底加载遮罩，避免页面先闪出浏览器时区或默认 UTC 的错误时间；
 * - 读取成功或失败（包括损坏/暂时不可用）都会放行，不无限遮罩、不锁死全站，
 *   系统设置页与其它非时间相关页面保持可访问；
 * - 读取失败后的重试保持内容挂载，不会再次遮住整页。
 */
export function SystemSettingsGate({ children }: { children: ReactNode }) {
  const query = useSystemSettingsQuery()
  const settled = query.isSuccess || query.isError
  const [settledOnce, setSettledOnce] = useState(settled)

  useEffect(() => {
    if (settled) setSettledOnce(true)
  }, [settled])

  const ready = settled || settledOnce
  useGlobalLoading(!ready, { solid: true })
  if (!ready) return null
  return children
}
