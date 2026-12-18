import { describe, expect, it } from 'vitest'
import type { AccountRow } from '@/api'
import { ACCOUNT_SITES_MAX } from '@loom/contracts/accounts'
import { confirmPendingTag } from '@/components/shared/tag-input'
import {
  addCreatedSite,
  addTag,
  diffAccountPatch,
  initialFormValues,
  normalizeCreateSiteIds,
  planAccountEditSubmit,
  toAccountInput,
  validateAccountForm,
} from '../account-form'
import type { AccountFormValues } from '../account-form'
import { makeAccount } from './account-fixture'

const account = makeAccount({
  id: 3,
  email: 'dev@example.com',
  tags: ['work', '代码托管'],
  site_ids: [5, 9],
  sites: [
    { id: 5, name: 'GitHub' },
    { id: 9, name: 'Vercel' },
  ],
  password_location: '1Password / 工作保险库',
  notes: '第一行备注\n第二行备注',
  is_active: false,
})

const validValues: AccountFormValues = {
  name: '',
  identifier: 'dev@example.com',
  email: '',
  tags: [],
  tagInput: '',
  siteIds: [],
  passwordLocation: '',
  notes: '',
  isActive: true,
}

describe('initialFormValues', () => {
  it('starts create mode empty with the switch on', () => {
    expect(initialFormValues()).toEqual({
      name: '',
      identifier: '',
      email: '',
      tags: [],
      tagInput: '',
      siteIds: [],
      passwordLocation: '',
      notes: '',
      isActive: true,
    })
  })

  it('refills every field from the edited account, including the switch state', () => {
    expect(initialFormValues(account)).toEqual({
      name: 'GitHub 工作号',
      identifier: '007-Dev@example.com',
      email: 'dev@example.com',
      tags: ['work', '代码托管'],
      tagInput: '',
      siteIds: [5, 9],
      passwordLocation: '1Password / 工作保险库',
      notes: '第一行备注\n第二行备注',
      isActive: false,
    })
  })

  it('maps null optionals to empty strings so clearing stays explicit', () => {
    expect(
      initialFormValues({
        ...account,
        name: null,
        email: null,
        password_location: null,
        notes: null,
        tags: [],
        site_ids: [],
        sites: [],
      }),
    ).toEqual({
      name: '',
      identifier: '007-Dev@example.com',
      email: '',
      tags: [],
      tagInput: '',
      siteIds: [],
      passwordLocation: '',
      notes: '',
      isActive: false,
    })
  })

  it('keeps login account, email, tags, sites and password location from the template', () => {
    const values = initialFormValues(null, account)

    expect(values.identifier).toBe('007-Dev@example.com')
    expect(values.email).toBe('dev@example.com')
    expect(values.tags).toEqual(['work', '代码托管'])
    expect(values.siteIds).toEqual([5, 9])
    expect(values.passwordLocation).toBe('1Password / 工作保险库')
  })

  it('clears the name and notes and defaults the switch to on, ignoring the template state', () => {
    const values = initialFormValues(null, { ...account, is_active: false })

    expect(values.name).toBe('')
    expect(values.notes).toBe('')
    expect(values.isActive).toBe(true)
  })

  it('maps null template optionals to empty strings', () => {
    expect(
      initialFormValues(null, {
        ...account,
        email: null,
        password_location: null,
        tags: [],
        site_ids: [],
        sites: [],
      }),
    ).toEqual({
      name: '',
      identifier: '007-Dev@example.com',
      email: '',
      tags: [],
      tagInput: '',
      siteIds: [],
      passwordLocation: '',
      notes: '',
      isActive: true,
    })
  })

  it('still refills every field when editing, ignoring the template', () => {
    const other: AccountRow = { ...account, identifier: 'ops@example.com', notes: '模板备注' }

    expect(initialFormValues(account, other)).toEqual(initialFormValues(account))
  })

  it('preselects the given site when creating without duplicating existing template sites', () => {
    expect(initialFormValues(null, null, 12).siteIds).toEqual([12])
    expect(initialFormValues(null, account, 12).siteIds).toEqual([5, 9, 12])
    expect(initialFormValues(null, account, 5).siteIds).toEqual([5, 9])
    // 不修改模板账号自己的站点数组。
    expect(account.site_ids).toEqual([5, 9])
  })

  it('ignores the create preset site when editing an account', () => {
    expect(initialFormValues(account, null, 12).siteIds).toEqual([5, 9])
    expect(initialFormValues(account, { ...account, site_ids: [1] }, 12).siteIds).toEqual([5, 9])
  })

  it('auto-selects a fixed site first without duplicates and keeps template sites', () => {
    expect(initialFormValues(null, null, undefined, 12).siteIds).toEqual([12])
    expect(initialFormValues(null, account, undefined, 12).siteIds).toEqual([12, 5, 9])
    // 模板里已经有固定站点时不重复，普通预选站点仍排在后面。
    expect(initialFormValues(null, account, 12, 12).siteIds).toEqual([12, 5, 9])
    expect(initialFormValues(null, account, 12, 7).siteIds).toEqual([7, 5, 9, 12])
  })

  it('ignores the fixed site when editing an account', () => {
    expect(initialFormValues(account, null, undefined, 12).siteIds).toEqual([5, 9])
    expect(
      initialFormValues(account, { ...account, site_ids: [1] }, undefined, 12).siteIds,
    ).toEqual([5, 9])
  })

  it('counts the fixed site within the site cap when the template is full', () => {
    const full = makeAccount({ site_ids: Array.from({ length: 100 }, (_, i) => i + 1) })
    const siteIds = initialFormValues(null, full, undefined, 200).siteIds

    expect(siteIds).toHaveLength(100)
    expect(siteIds[0]).toBe(200)
    expect(new Set(siteIds).size).toBe(100)
    expect(siteIds).not.toContain(100)
  })
})

describe('normalizeCreateSiteIds', () => {
  it('puts the fixed site first, removes duplicates and respects the cap', () => {
    expect(normalizeCreateSiteIds([9, 5, 9], 7)).toEqual([7, 9, 5])
    expect(normalizeCreateSiteIds([9, 7, 5, 9], 7)).toEqual([7, 9, 5])
    const full = Array.from({ length: 100 }, (_, i) => i + 1)
    expect(normalizeCreateSiteIds(full, 200)).toEqual([200, ...full.slice(0, 99)])
  })
})

describe('addCreatedSite', () => {
  const filled: AccountFormValues = {
    ...validValues,
    name: '工作号',
    identifier: 'work@example.com',
    tags: ['work'],
    tagInput: '待确认标签',
    siteIds: [9, 5],
    passwordLocation: '1Password',
    notes: '保留备注',
    isActive: false,
  }

  it('appends the new site while preserving every other input and the existing order', () => {
    const next = addCreatedSite(filled, 21)

    expect(next).toEqual({ ...filled, siteIds: [9, 5, 21] })
    // 不改动传入的草稿对象，便于 React 状态比较与复用。
    expect(filled.siteIds).toEqual([9, 5])
  })

  it('does not append a site that is already selected', () => {
    expect(addCreatedSite(filled, 5)).toBe(filled)
    expect(addCreatedSite(filled, 7, 7)).toBe(filled)
  })

  it('allows the last slot and stops at the 100-site cap', () => {
    const almost = Array.from({ length: ACCOUNT_SITES_MAX - 1 }, (_, index) => index + 1)
    const before = { ...validValues, siteIds: almost }
    const atMax = addCreatedSite(before, 500)

    expect(atMax.siteIds).toEqual([...almost, 500])
    expect(addCreatedSite(atMax, 501)).toBe(atMax)
  })

  it('counts a fixed site that is not yet in siteIds toward the cap', () => {
    const almost = Array.from({ length: ACCOUNT_SITES_MAX - 1 }, (_, index) => index + 1000)
    const before = { ...validValues, siteIds: almost }

    expect(addCreatedSite(before, 500, 7)).toBe(before)
    expect(addCreatedSite({ ...validValues, siteIds: [] }, 500, 7).siteIds).toEqual([500])
  })

  it('keeps the created site ordered at the end of the create payload', () => {
    const next = addCreatedSite(filled, 21)
    expect(toAccountInput(next).site_ids).toEqual([9, 5, 21])
  })
})

describe('validateAccountForm', () => {
  it('passes when only the required identifier is filled', () => {
    expect(validateAccountForm(validValues)).toEqual({})
  })

  it('requires the identifier after trimming', () => {
    expect(validateAccountForm({ ...validValues, identifier: '' }).identifier).toBe(
      '登录账号不能为空',
    )
    expect(validateAccountForm({ ...validValues, identifier: '   ' }).identifier).toBe(
      '登录账号不能为空',
    )
  })

  it('caps the identifier at 254 characters', () => {
    expect(
      validateAccountForm({ ...validValues, identifier: 'a'.repeat(254) }).identifier,
    ).toBeUndefined()
    expect(validateAccountForm({ ...validValues, identifier: 'a'.repeat(255) }).identifier).toBe(
      '登录账号最多 254 个字符',
    )
  })

  it('keeps the optional name empty but caps it at 100 characters', () => {
    expect(validateAccountForm({ ...validValues, name: '' }).name).toBeUndefined()
    expect(validateAccountForm({ ...validValues, name: '名'.repeat(100) }).name).toBeUndefined()
    expect(validateAccountForm({ ...validValues, name: '名'.repeat(101) }).name).toBe(
      '名称最多 100 个字符',
    )
  })

  it('accepts well-formed optional emails, including plus addressing and subdomains', () => {
    expect(
      validateAccountForm({ ...validValues, email: 'user+tag@sub.example.io' }).email,
    ).toBeUndefined()
    expect(validateAccountForm({ ...validValues, email: 'USER@EXAMPLE.COM' }).email).toBeUndefined()
  })

  it('rejects malformed emails with the contract wording', () => {
    for (const email of ['plain', 'a@', '@b.com', 'a b@c.com', 'a@b']) {
      expect(validateAccountForm({ ...validValues, email }).email).toBe('邮箱格式无效')
    }
  })

  it('rejects emails whose local part or domain labels break the contract rules', () => {
    expect(
      validateAccountForm({ ...validValues, email: `${'a'.repeat(65)}@example.com` }).email,
    ).toBe('邮箱格式无效')
    expect(validateAccountForm({ ...validValues, email: `a@${'b'.repeat(64)}.com` }).email).toBe(
      '邮箱格式无效',
    )
    expect(validateAccountForm({ ...validValues, email: 'a@-bad.com' }).email).toBe('邮箱格式无效')
    expect(validateAccountForm({ ...validValues, email: 'a@bad-.com' }).email).toBe('邮箱格式无效')
  })

  it('caps the email at 254 characters', () => {
    const local = 'a'.repeat(250)
    expect(validateAccountForm({ ...validValues, email: `${local}@example.com` }).email).toBe(
      '邮箱最多 254 个字符',
    )
  })

  it('caps the password location at 200 characters', () => {
    expect(
      validateAccountForm({ ...validValues, passwordLocation: '库'.repeat(200) }).passwordLocation,
    ).toBeUndefined()
    expect(
      validateAccountForm({ ...validValues, passwordLocation: '库'.repeat(201) }).passwordLocation,
    ).toBe('密码位置最多 200 个字符')
  })

  it('caps notes at 500 characters on the raw value as a fallback to maxLength', () => {
    expect(validateAccountForm({ ...validValues, notes: '注'.repeat(500) }).notes).toBeUndefined()
    expect(validateAccountForm({ ...validValues, notes: '注'.repeat(501) }).notes).toBe(
      '备注最多 500 个字符',
    )
  })
})

describe('toAccountInput', () => {
  it('trims the identifier while preserving case and leading zeros', () => {
    const input = toAccountInput({ ...validValues, identifier: '  007Dev@Example.com  ' })

    expect(input.identifier).toBe('007Dev@Example.com')
  })

  it('converts empty optionals to null and trims filled ones, keeping notes as typed', () => {
    const input = toAccountInput({
      ...validValues,
      name: '  GitHub  ',
      email: ' dev@example.com ',
      passwordLocation: '',
      notes: '  第一行\n第二行  ',
    })

    expect(input).toEqual({
      name: 'GitHub',
      identifier: 'dev@example.com',
      email: 'dev@example.com',
      tags: [],
      site_ids: [],
      password_location: null,
      notes: '  第一行\n第二行  ',
      is_active: true,
    })
  })

  it('keeps notes whitespace and newlines, clearing only the empty string', () => {
    // 与后端契约一致：备注不做 trim，长度按原文校验；仅空字符串转 null 表示清空。
    expect(toAccountInput({ ...validValues, notes: '' }).notes).toBeNull()
    expect(toAccountInput({ ...validValues, notes: '   ' }).notes).toBe('   ')
    expect(toAccountInput({ ...validValues, notes: '\n留白\n' }).notes).toBe('\n留白\n')
  })

  it('passes the already normalized tags and the switch state through', () => {
    const input = toAccountInput({ ...validValues, tags: ['work', '代码'], isActive: false })

    expect(input.tags).toEqual(['work', '代码'])
    expect(input.is_active).toBe(false)
  })

  it('passes the selected site ids through in selection order', () => {
    const input = toAccountInput({ ...validValues, siteIds: [9, 5, 9] })

    expect(input.site_ids).toEqual([9, 5, 9])
  })
})

describe('diffAccountPatch', () => {
  it('returns null when nothing changed, including the untouched switch', () => {
    expect(diffAccountPatch(account, initialFormValues(account))).toBeNull()
  })

  it('sends only the fields that actually changed', () => {
    const next: AccountFormValues = {
      ...initialFormValues(account),
      name: '  新名字  ',
      email: 'ops@example.com',
      tags: ['work'],
      siteIds: [5],
      passwordLocation: 'Bitwarden',
    }

    expect(diffAccountPatch(account, next)).toEqual({
      name: '新名字',
      email: 'ops@example.com',
      tags: ['work'],
      site_ids: [5],
      password_location: 'Bitwarden',
    })
  })

  it('sends site_ids only when the list or its order changed', () => {
    // 顺序不同也算变化：PATCH 会带上新的顺序。
    const reordered = diffAccountPatch(account, {
      ...initialFormValues(account),
      siteIds: [9, 5],
    })
    expect(reordered).toEqual({ site_ids: [9, 5] })

    // 完全一致时不带该字段。
    const same = diffAccountPatch(account, initialFormValues(account))
    expect(same ?? {}).not.toHaveProperty('site_ids')

    // 清空成空数组要发送，表示清空关联。
    const cleared = diffAccountPatch(account, { ...initialFormValues(account), siteIds: [] })
    expect(cleared).toEqual({ site_ids: [] })
  })

  it('sends is_active only when the switch changed', () => {
    const unchanged = diffAccountPatch(account, initialFormValues(account))
    expect(unchanged ?? {}).not.toHaveProperty('is_active')

    const toggled = diffAccountPatch(account, { ...initialFormValues(account), isActive: true })
    expect(toggled).toEqual({ is_active: true })
  })

  it('compares notes by raw value, whitespace and newlines included', () => {
    const withPaddedNotes = { ...initialFormValues(account), notes: ' 第一行备注\n第二行备注 ' }
    expect(diffAccountPatch(account, withPaddedNotes)).toEqual({
      notes: ' 第一行备注\n第二行备注 ',
    })

    const sameNotes = { ...initialFormValues(account), notes: '第一行备注\n第二行备注' }
    expect(diffAccountPatch(account, sameNotes)).toBeNull()
  })
})

describe('addTag', () => {
  it('trims and folds ASCII case but keeps non-ASCII characters as typed', () => {
    expect(addTag([], ' Work ')).toEqual({ tags: ['work'], error: null })
    expect(addTag([], ' Äabc ')).toEqual({ tags: ['Äabc'], error: null })
    expect(addTag([], ' 代码 ')).toEqual({ tags: ['代码'], error: null })
  })

  it('deduplicates case-insensitively without an error', () => {
    expect(addTag(['work'], 'WORK')).toEqual({ tags: ['work'], error: null })
  })

  it('rejects tags longer than 20 characters', () => {
    expect(addTag([], '标'.repeat(21)).error).toBe('标签最多 20 个字符')
  })

  it('rejects the 11th tag on one account', () => {
    const tags = Array.from({ length: 10 }, (_, i) => `tag-${i}`)
    expect(addTag(tags, 'one-more').error).toBe('每个账号最多 10 个标签')
  })
})

describe('confirmPendingTag', () => {
  it('returns the values untouched when the input holds no pending tag', () => {
    const values = { ...validValues, tagInput: '   ' }
    expect(confirmPendingTag(values, addTag)).toEqual({ values, error: null })
  })

  it('merges the pending tag and clears the input', () => {
    const result = confirmPendingTag(
      { ...validValues, tags: ['work'], tagInput: ' 新标签 ' },
      addTag,
    )

    expect(result.values.tags).toEqual(['work', '新标签'])
    expect(result.values.tagInput).toBe('')
    expect(result.error).toBeNull()
  })

  it('keeps the input and reports the error when the pending tag is invalid', () => {
    const result = confirmPendingTag({ ...validValues, tagInput: '标'.repeat(21) }, addTag)

    expect(result.values.tagInput).toBe('标'.repeat(21))
    expect(result.values.tags).toEqual([])
    expect(result.error).toBe('标签最多 20 个字符')
  })
})

describe('planAccountEditSubmit', () => {
  const editable = makeAccount({
    id: 5,
    name: '工作号',
    identifier: 'work@example.com',
    email: 'work@example.com',
    site_ids: [5],
  })

  it('closes without writing when nothing changed', () => {
    expect(planAccountEditSubmit(editable, initialFormValues(editable), 1)).toEqual({
      kind: 'unchanged',
    })
  })

  it('saves directly when the patch does not write site_ids', () => {
    const values = { ...initialFormValues(editable), notes: '只改备注' }
    expect(planAccountEditSubmit(editable, values, 3)).toEqual({
      kind: 'direct',
      submit: { mode: 'edit', accountId: 5, input: { notes: '只改备注' }, round: 3 },
    })
  })

  it('saves directly when the final site set is cleared to empty', () => {
    const values = { ...initialFormValues(editable), siteIds: [] }
    expect(planAccountEditSubmit(editable, values, 2)).toEqual({
      kind: 'direct',
      submit: { mode: 'edit', accountId: 5, input: { site_ids: [] }, round: 2 },
    })
  })

  it('checks fresh domains for a local pure addition instead of trusting the snapshot', () => {
    const values = { ...initialFormValues(editable), siteIds: [5, 7] }
    expect(planAccountEditSubmit(editable, values, 4)).toEqual({
      kind: 'check',
      request: {
        submit: { mode: 'edit', accountId: 5, input: { site_ids: [5, 7] }, round: 4 },
        check: {
          account: { id: 5, name: '工作号', identifier: 'work@example.com' },
          nextSiteIds: [5, 7],
        },
      },
    })
  })

  it('checks fresh domains even for a local reorder of the same site snapshot', () => {
    const multiSite = makeAccount({ ...editable, site_ids: [5, 9] })
    const values = { ...initialFormValues(multiSite), siteIds: [9, 5] }
    const plan = planAccountEditSubmit(multiSite, values, 1)
    expect(plan.kind).toBe('check')
    if (plan.kind !== 'check') return
    expect(plan.request.submit).toMatchObject({ input: { site_ids: [9, 5] } })
    expect(plan.request.check.nextSiteIds).toEqual([9, 5])
  })
})
