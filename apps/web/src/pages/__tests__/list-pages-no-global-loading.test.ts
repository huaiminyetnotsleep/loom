import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** 三个列表页：加载态已改为骨架屏，不允许再引用全局加载层。 */
const LIST_PAGES = ['DomainsPage.tsx', 'SitesPage.tsx', 'AccountsPage.tsx'] as const

describe('list pages keep their loading state off the global loading layer', () => {
  it.each(LIST_PAGES)('%s no longer references useGlobalLoading', (file) => {
    const source = readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8')
    expect(source).not.toContain('useGlobalLoading')
    expect(source).not.toContain('stores/loading')
  })
})
