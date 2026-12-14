import { describe, expect, it } from 'vitest'
import { AUTH_USERNAME, readSubmittedValues } from '../auth-form'

function formData(values: Record<string, string>): FormData {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) {
    data.append(name, value)
  }
  return data
}

describe('readSubmittedValues', () => {
  it('读取密码、确认密码与初始化令牌', () => {
    expect(
      readSubmittedValues(
        formData({ password: 'correct horse', confirmPassword: 'correct horse', setupToken: 't' }),
      ),
    ).toEqual({ password: 'correct horse', confirm: 'correct horse', setupToken: 't' })
  })

  it('缺字段时返回空字符串', () => {
    expect(readSubmittedValues(formData({}))).toEqual({
      password: '',
      confirm: '',
      setupToken: '',
    })
    expect(readSubmittedValues(formData({ password: 'only-password' }))).toEqual({
      password: 'only-password',
      confirm: '',
      setupToken: '',
    })
  })

  it('忽略隐藏用户名，不把它当作表单值', () => {
    const values = readSubmittedValues(
      formData({ username: 'someone-else', password: 'pw', confirmPassword: 'pw' }),
    )
    expect(values).toEqual({ password: 'pw', confirm: 'pw', setupToken: '' })
    expect(Object.values(values)).not.toContain('someone-else')
  })
})

describe('AUTH_USERNAME', () => {
  it('固定为 Loom 专属用户名，供密码管理器识别同一账号', () => {
    expect(AUTH_USERNAME).toBe('loom-admin')
  })
})
