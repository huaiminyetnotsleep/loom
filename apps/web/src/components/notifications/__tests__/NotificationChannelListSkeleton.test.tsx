import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NotificationChannelListSkeleton } from '../NotificationChannelListSkeleton'

describe('NotificationChannelListSkeleton', () => {
  it('renders both the narrow card skeleton and the wide table skeleton', () => {
    const markup = renderToStaticMarkup(<NotificationChannelListSkeleton />)

    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-busy="true"')
    expect(markup.match(/data-slot="notification-channel-card-skeleton"/g)).toHaveLength(4)
    expect(markup.match(/加载中…/g)).toHaveLength(2)
    for (const label of ['类型', '名称', '凭据', '最近发送', '启用', '操作']) {
      expect(markup).toContain(label)
    }
    expect(markup).toContain('lg:hidden')
    expect(markup).toContain('hidden lg:block')
  })
})
