import { describe, expect, it } from 'vitest'
import { searchDebouncePending } from '../use-list-query'

describe('searchDebouncePending', () => {
  it('reports a gap only while the trimmed input differs from the committed term', () => {
    // 输入框现值与已提交词一致：不在防抖间隙。
    expect(searchDebouncePending('git', 'git')).toBe(false)
    // 搜索词提交前会去首尾空格：仅空格差异不算变化。
    expect(searchDebouncePending('  git  ', 'git')).toBe(false)
    // 纯空白输入去空格后与空搜索词一致：防抖定时器都不会启动，不在间隙。
    expect(searchDebouncePending('   ', '')).toBe(false)
    // 刚开始输入新词：列表仍是旧结果，处于防抖间隙；清空输入同理。
    expect(searchDebouncePending('gith', 'git')).toBe(true)
    expect(searchDebouncePending('', 'git')).toBe(true)
  })
})
