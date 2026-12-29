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

  it('keeps domains, sites and accounts in management order', () => {
    const management = navGroups.find((group) => group.title === '管理')
    expect(management?.items.map((item) => item.href)).toEqual(['/', '/sites', '/accounts'])
    expect(management?.items.map((item) => item.label)).toEqual(['域名', '站点', '账号'])
  })

  it('adds a separate system group with system settings, operation logs, task logs and notification settings in order', () => {
    expect(navGroups.map((group) => group.title)).toEqual(['管理', '系统'])
    const system = navGroups[1]
    expect(system?.items).toHaveLength(4)
    expect(system?.items[0]).toMatchObject({ href: '/system-settings', label: '系统设置' })
    expect(system?.items[1]).toMatchObject({ href: '/logs', label: '操作日志' })
    expect(system?.items[2]).toMatchObject({ href: '/task-logs', label: '任务日志' })
    expect(system?.items[3]).toMatchObject({ href: '/notifications', label: '通知设置' })
    expect(isActive('/system-settings', system?.items[0]?.href ?? '')).toBe(true)
    expect(isActive('/system-settings/1', system?.items[0]?.href ?? '')).toBe(true)
    expect(isActive('/system-settings-other', system?.items[0]?.href ?? '')).toBe(false)
    expect(isActive('/logs', system?.items[1]?.href ?? '')).toBe(true)
    expect(isActive('/logs/1', system?.items[1]?.href ?? '')).toBe(true)
    expect(isActive('/logs-other', system?.items[1]?.href ?? '')).toBe(false)
    expect(isActive('/task-logs', system?.items[2]?.href ?? '')).toBe(true)
    expect(isActive('/task-logs/1', system?.items[2]?.href ?? '')).toBe(true)
    expect(isActive('/task-logs-other', system?.items[2]?.href ?? '')).toBe(false)
    expect(isActive('/notifications', system?.items[3]?.href ?? '')).toBe(true)
    expect(isActive('/notifications/1', system?.items[3]?.href ?? '')).toBe(true)
    expect(isActive('/notifications-other', system?.items[3]?.href ?? '')).toBe(false)
    expect(isActive('/sites', '/logs')).toBe(false)
    expect(isActive('/logs', '/task-logs')).toBe(false)
    expect(isActive('/task-logs', '/notifications')).toBe(false)
    expect(isActive('/notifications', '/system-settings')).toBe(false)
  })
})
