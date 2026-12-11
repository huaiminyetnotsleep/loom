import { useState } from 'react'
import { cn } from '@/lib/utils'
import type { SiteRow } from '@/api'
import { faviconUrl, siteInitial } from './site-icon'

export interface SiteIconProps {
  site: Pick<SiteRow, 'name' | 'url' | 'icon_url'>
  className?: string
}

/**
 * 站点图标：圆角方块内始终显示名称首字；有图标来源（icon_url 优先，其次源站
 * favicon）时在其上叠加 <img>，加载成功前不可见、失败后保持不可见且不重试，
 * 因此任何情况下都不会出现浏览器的破图标志。来源变化时重置加载状态。
 */
export function SiteIcon({ site, className }: SiteIconProps) {
  const source = site.icon_url ?? faviconUrl(site.url)
  const [status, setStatus] = useState<'pending' | 'loaded' | 'failed'>('pending')
  const [lastSource, setLastSource] = useState(source)
  if (lastSource !== source) {
    // 渲染期重置（React 官方模式）：来源变化立即回到待加载状态，不闪现旧图。
    setLastSource(source)
    setStatus('pending')
  }

  return (
    <span
      className={cn(
        'relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-xs font-medium text-muted-foreground select-none',
        className,
      )}
    >
      <span aria-hidden="true">{siteInitial(site.name)}</span>
      {source && (
        <img
          key={source}
          src={source}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className={cn(
            'absolute inset-0 size-full object-cover',
            status === 'loaded' ? 'opacity-100' : 'opacity-0',
          )}
          onLoad={() => setStatus('loaded')}
          onError={() => setStatus('failed')}
        />
      )}
    </span>
  )
}
