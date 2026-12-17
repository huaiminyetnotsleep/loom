import { describe, expect, it } from 'vitest'
import type { SiteRow } from '@/api'
import { initialFormValues, siteFieldsChanged, toSiteInput, validateSiteForm } from '../site-form'

const validValues = {
  name: 'Home NAS',
  url: 'http://nas.local:5000',
  category: '家庭服务',
  iconUrl: '',
  notes: '',
}

describe('validateSiteForm', () => {
  it('accepts localhost and intranet IP addresses as valid URLs', () => {
    expect(validateSiteForm({ ...validValues, url: 'http://localhost:3000' })).toEqual({})
    expect(validateSiteForm({ ...validValues, url: 'http://192.168.1.10:8080' })).toEqual({})
  })

  it('accepts a fully valid form', () => {
    expect(validateSiteForm(validValues)).toEqual({})
  })

  it('requires the name and reports it under the name field', () => {
    const errors = validateSiteForm({ ...validValues, name: '   ' })
    expect(errors.name).toBe('请输入站点名称')
    expect(errors.url).toBeUndefined()
  })

  it('requires the URL and reports it under the url field', () => {
    const errors = validateSiteForm({ ...validValues, url: '' })
    expect(errors.url).toBe('请输入网站地址')
  })

  it('rejects URLs that are not http(s) or miss the //', () => {
    for (const url of ['javascript:alert(1)', 'example.com', 'http:example.com']) {
      const errors = validateSiteForm({ ...validValues, url })
      expect(errors.url).toBe('网站地址必须是 http:// 或 https:// 开头的完整网址')
    }
  })

  it('reports length errors using the shared contract limits', () => {
    const errors = validateSiteForm({
      name: '站'.repeat(51),
      url: 'https://example.com',
      category: '类'.repeat(21),
      iconUrl: 'https://example.com/'.concat('a'.repeat(1981)),
      notes: '注'.repeat(2001),
    })

    expect(errors.name).toBe('站点名称最多 50 个字符')
    expect(errors.category).toBe('分类最多 20 个字符')
    expect(errors.iconUrl).toBe('图标地址最多 2000 个字符')
    expect(errors.notes).toBe('备注最多 2000 个字符')
    expect(errors.url).toBeUndefined()
  })

  it('rejects an icon URL that is filled but not a valid http(s) URL', () => {
    const errors = validateSiteForm({ ...validValues, iconUrl: 'javascript:alert(1)' })
    expect(errors.iconUrl).toBe('图标地址必须是 http:// 或 https:// 开头的完整网址')
  })

  it('allows an empty icon URL and empty notes', () => {
    expect(validateSiteForm({ ...validValues, iconUrl: '', notes: '' })).toEqual({})
  })
})

describe('toSiteInput', () => {
  it('trims all five fields and sends empty optional fields as null', () => {
    expect(
      toSiteInput({
        name: '  V2EX  ',
        url: '  https://v2ex.com  ',
        category: '  论坛  ',
        iconUrl: '   ',
        notes: '  每天看看  ',
      }),
    ).toEqual({
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: '论坛',
      icon_url: null,
      notes: '每天看看',
    })
  })

  it('keeps a filled icon URL and notes and nulls the empty category', () => {
    expect(
      toSiteInput({
        name: 'Cloudflare',
        url: 'https://dash.cloudflare.com',
        category: '',
        iconUrl: 'https://example.com/favicon.ico',
        notes: '控制台入口',
      }),
    ).toEqual({
      name: 'Cloudflare',
      url: 'https://dash.cloudflare.com',
      category: null,
      icon_url: 'https://example.com/favicon.ico',
      notes: '控制台入口',
    })
  })
})

describe('siteFieldsChanged', () => {
  const site: SiteRow = {
    id: 3,
    name: 'V2EX',
    url: 'https://v2ex.com',
    category: '论坛',
    icon_url: null,
    notes: '每天看看',
    is_active: true,
  }

  it('treats the untouched normalized form as unchanged', () => {
    expect(siteFieldsChanged(initialFormValues(site), site)).toBe(false)
    expect(
      siteFieldsChanged(
        {
          name: ' V2EX ',
          url: ' https://v2ex.com ',
          category: '论坛',
          iconUrl: '',
          notes: '每天看看',
        },
        site,
      ),
    ).toBe(false)
  })

  it('detects any changed text field including clearing an optional one', () => {
    expect(siteFieldsChanged({ ...initialFormValues(site), name: 'V2EX 社区' }, site)).toBe(true)
    expect(siteFieldsChanged({ ...initialFormValues(site), category: '' }, site)).toBe(true)
    expect(siteFieldsChanged({ ...initialFormValues(site), notes: '' }, site)).toBe(true)
    expect(
      siteFieldsChanged({ ...initialFormValues(site), iconUrl: 'https://x.test/i.png' }, site),
    ).toBe(true)
  })
})

describe('initialFormValues', () => {
  it('returns all-empty values for creation', () => {
    expect(initialFormValues()).toEqual({
      name: '',
      url: '',
      category: '',
      iconUrl: '',
      notes: '',
    })
    expect(initialFormValues(null)).toEqual(initialFormValues())
  })

  it('maps the current site values and renders null fields as empty strings', () => {
    const site: SiteRow = {
      id: 3,
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: null,
      icon_url: 'https://example.com/favicon.ico',
      notes: null,
      is_active: true,
    }
    expect(initialFormValues(site)).toEqual({
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: '',
      iconUrl: 'https://example.com/favicon.ico',
      notes: '',
    })
  })
})
