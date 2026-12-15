import { describe, expect, it } from 'vitest'
import { SITE_VIEW_STORAGE_KEY, parseStoredSiteView } from '../site-view'

describe('parseStoredSiteView', () => {
  it('未存储时返回默认卡片', () => {
    expect(parseStoredSiteView(null)).toBe('card')
  })

  it('合法值原样返回', () => {
    expect(parseStoredSiteView('card')).toBe('card')
    expect(parseStoredSiteView('table')).toBe('table')
  })

  it('非法值回退卡片', () => {
    expect(parseStoredSiteView('')).toBe('card')
    expect(parseStoredSiteView('grid')).toBe('card')
    expect(parseStoredSiteView('TABLE')).toBe('card')
    expect(parseStoredSiteView(' table ')).toBe('card')
  })

  it('使用独立的站点视图存储键', () => {
    expect(SITE_VIEW_STORAGE_KEY).toBe('loom-sites-view')
  })
})
