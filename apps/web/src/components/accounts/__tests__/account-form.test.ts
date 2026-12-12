import { describe, expect, it } from 'vitest'
import type { AccountRow } from '@/api'
import {
  addTag,
  confirmPendingTag,
  initialFormValues,
  toAccountInput,
  validateAccountForm,
} from '../account-form'
import type { AccountFormValues } from '../account-form'

const account: AccountRow = {
  id: 3,
  name: 'GitHub 工作号',
  identifier: '007-Dev@example.com',
  email: 'dev@example.com',
  tags: ['work', '代码托管'],
  password_location: '1Password / 工作保险库',
  notes: '第一行备注\n第二行备注',
  is_active: false,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
}

const validValues: AccountFormValues = {
  name: '',
  identifier: 'dev@example.com',
  email: '',
  tags: [],
  tagInput: '',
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
      }),
    ).toEqual({
      name: '',
      identifier: '007-Dev@example.com',
      email: '',
      tags: [],
      tagInput: '',
      passwordLocation: '',
      notes: '',
      isActive: false,
    })
  })

  it('keeps login account, email, tags and password location from the template', () => {
    const values = initialFormValues(null, account)

    expect(values.identifier).toBe('007-Dev@example.com')
    expect(values.email).toBe('dev@example.com')
    expect(values.tags).toEqual(['work', '代码托管'])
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
      }),
    ).toEqual({
      name: '',
      identifier: '007-Dev@example.com',
      email: '',
      tags: [],
      tagInput: '',
      passwordLocation: '',
      notes: '',
      isActive: true,
    })
  })

  it('still refills every field when editing, ignoring the template', () => {
    const other: AccountRow = { ...account, identifier: 'ops@example.com', notes: '模板备注' }

    expect(initialFormValues(account, other)).toEqual(initialFormValues(account))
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

  it('converts empty optionals to null and trims filled ones', () => {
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
      password_location: null,
      notes: '第一行\n第二行',
      is_active: true,
    })
  })

  it('passes the already normalized tags and the switch state through', () => {
    const input = toAccountInput({ ...validValues, tags: ['work', '代码'], isActive: false })

    expect(input.tags).toEqual(['work', '代码'])
    expect(input.is_active).toBe(false)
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
    expect(confirmPendingTag(values)).toEqual({ values, error: null })
  })

  it('merges the pending tag and clears the input', () => {
    const result = confirmPendingTag({ ...validValues, tags: ['work'], tagInput: ' 新标签 ' })

    expect(result.values.tags).toEqual(['work', '新标签'])
    expect(result.values.tagInput).toBe('')
    expect(result.error).toBeNull()
  })

  it('keeps the input and reports the error when the pending tag is invalid', () => {
    const result = confirmPendingTag({ ...validValues, tagInput: '标'.repeat(21) })

    expect(result.values.tagInput).toBe('标'.repeat(21))
    expect(result.values.tags).toEqual([])
    expect(result.error).toBe('标签最多 20 个字符')
  })
})
