import { describe, expect, it } from 'vitest'
import { isActive, navGroups } from './nav-links'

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
  })
})

describe('navGroups', () => {
  it('has unique hrefs and non-empty labels and descriptions', () => {
    const items = navGroups.flatMap((group) => group.items)
    const hrefs = items.map((item) => item.href)
    expect(new Set(hrefs).size).toBe(hrefs.length)
    for (const item of items) {
      expect(item.label.length).toBeGreaterThan(0)
      expect(item.description.length).toBeGreaterThan(0)
    }
  })
})
