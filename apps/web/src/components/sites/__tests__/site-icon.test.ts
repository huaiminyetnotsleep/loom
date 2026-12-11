import { describe, expect, it } from 'vitest'
import { faviconUrl, siteInitial } from '../site-icon'

describe('faviconUrl', () => {
  it('keeps the port, lowercases the host and drops path and query', () => {
    expect(faviconUrl('https://Example.COM:8443/path/to/page?x=1')).toBe(
      'https://example.com:8443/favicon.ico',
    )
  })

  it('returns the origin favicon for path and query only', () => {
    expect(faviconUrl('https://example.com/app/index.html?tab=2')).toBe(
      'https://example.com/favicon.ico',
    )
  })

  it('accepts bare single-label hosts like a NAS', () => {
    expect(faviconUrl('http://nas/admin')).toBe('http://nas/favicon.ico')
  })

  it('keeps the brackets and port of IPv6 origins', () => {
    expect(faviconUrl('http://[::1]:3000/app')).toBe('http://[::1]:3000/favicon.ico')
  })

  it('rejects non-http protocols', () => {
    expect(faviconUrl('ftp://example.com')).toBeNull()
    expect(faviconUrl('javascript:alert(1)')).toBeNull()
    expect(faviconUrl('data:text/plain,hello')).toBeNull()
  })

  it('rejects unparseable addresses', () => {
    expect(faviconUrl('not a url')).toBeNull()
    expect(faviconUrl('')).toBeNull()
  })
})

describe('siteInitial', () => {
  it('uppercases ASCII letters after trimming', () => {
    expect(siteInitial('example.com')).toBe('E')
    expect(siteInitial('  nas  ')).toBe('N')
  })

  it('keeps the first non-ASCII character as-is', () => {
    expect(siteInitial('博客园')).toBe('博')
    expect(siteInitial('Ünter')).toBe('Ü')
  })

  it('takes the first character by code point, not code unit', () => {
    expect(siteInitial('𝐀bc')).toBe('𝐀')
    expect(siteInitial('🍎果园')).toBe('🍎')
  })

  it('returns an empty string for blank names', () => {
    expect(siteInitial('   ')).toBe('')
  })
})
