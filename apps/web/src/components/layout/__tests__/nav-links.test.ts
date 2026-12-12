import { describe, expect, it } from 'vitest'
import { isActive, navGroups } from '../nav-links'

describe('isActive', () => {
  it('matches the root path exactly', () => {
    expect(isActive('/', '/')).toBe(true)
    expect(isActive('/login', '/')).toBe(false)
  })

  it('matches a section path by exact or child prefix', () => {
    expect(isActive('/domains', '/domains')).toBe(true)
    expect(isActive('/domains/1', '/domains')).toBe(true)
    expect(isActive('/domains-other', '/domains')).toBe(false)
    expect(isActive('/', '/domains')).toBe(false)
    expect(isActive('/accounts', '/accounts')).toBe(true)
    expect(isActive('/accounts/1', '/accounts')).toBe(true)
    expect(isActive('/accounts-other', '/accounts')).toBe(false)
  })
})

describe('navGroups', () => {
  it('has unique hrefs and non-empty labels', () => {
    const items = navGroups.flatMap((group) => group.items)
    const hrefs = items.map((item) => item.href)
    expect(new Set(hrefs).size).toBe(hrefs.length)
    for (const item of items) {
      expect(item.label.length).toBeGreaterThan(0)
    }
  })

  it('lists domains, sites and accounts in management order', () => {
    const items = navGroups.flatMap((group) => group.items)
    expect(items.map((item) => item.href)).toEqual(['/', '/sites', '/accounts'])
    expect(items.map((item) => item.label)).toEqual(['域名', '站点', '账号'])
  })
})
