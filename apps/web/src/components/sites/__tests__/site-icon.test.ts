import { describe, expect, it } from 'vitest'
import { faviconUrl, previewIconUrl, previewSiteUrl, siteInitial } from '../site-icon'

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

  it('rejects scheme-only addresses that the URL parser would normalize', () => {
    // `http:example.com` 缺 `//`，浏览器会把它解析成 http://example.com/，不允许发出请求。
    expect(faviconUrl('http:example.com')).toBeNull()
    expect(faviconUrl('https:example.com')).toBeNull()
  })
})

describe('previewSiteUrl', () => {
  it('returns the trimmed value for valid http(s) addresses', () => {
    expect(previewSiteUrl('  https://example.com  ')).toBe('https://example.com')
    expect(previewSiteUrl('http://localhost:3000')).toBe('http://localhost:3000')
    expect(previewSiteUrl('http://192.168.1.10:8080')).toBe('http://192.168.1.10:8080')
  })

  it('returns an empty string for blank or invalid values', () => {
    expect(previewSiteUrl('')).toBe('')
    expect(previewSiteUrl('   ')).toBe('')
    expect(previewSiteUrl('example.com')).toBe('')
    expect(previewSiteUrl('http:example.com')).toBe('')
    expect(previewSiteUrl('javascript:alert(1)')).toBe('')
  })
})

describe('previewIconUrl', () => {
  it('returns the trimmed value when filled and valid', () => {
    expect(previewIconUrl('  http://127.0.0.1:3977/favicon.svg  ')).toBe(
      'http://127.0.0.1:3977/favicon.svg',
    )
    expect(previewIconUrl('https://cdn.example/icon.png')).toBe('https://cdn.example/icon.png')
  })

  it('returns null when blank or invalid', () => {
    expect(previewIconUrl('')).toBeNull()
    expect(previewIconUrl('   ')).toBeNull()
    expect(previewIconUrl('example.co')).toBeNull()
    expect(previewIconUrl('https:example.co')).toBeNull()
    expect(previewIconUrl('javascript:alert(1)')).toBeNull()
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
