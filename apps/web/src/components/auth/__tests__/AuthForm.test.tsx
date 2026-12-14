import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { AuthForm } from '../AuthForm'
import { AUTH_USERNAME } from '../auth-form'

function render(mode: 'setup' | 'login', locked = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <AuthForm mode={mode} locked={locked} onAuthSuccess={() => {}} />
    </QueryClientProvider>,
  )
}

/** 取出指定 name 的 input 标签，避免断言串到其他字段或按钮。 */
function inputTag(markup: string, name: string): string {
  const tag = markup.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0]
  expect(tag).toBeDefined()
  return tag ?? ''
}

/** 属性名转小写再断言：HTML 大小写不敏感，避免绑定 React 的序列化细节。 */
function lowerTag(markup: string, name: string): string {
  return inputTag(markup, name).toLowerCase()
}

describe('AuthForm', () => {
  it('登录模式：隐藏用户名供密码管理器识别，密码按 current-password 自动填充', () => {
    const markup = render('login')
    const username = lowerTag(markup, 'username')

    expect(username).toContain(`value="${AUTH_USERNAME}"`)
    expect(username).toContain('autocomplete="username"')
    expect(username).toContain('readonly')
    expect(username).toContain('tabindex="-1"')
    expect(username).toContain('inert')
    expect(username).toContain('sr-only')

    const password = lowerTag(markup, 'password')
    expect(password).toContain('id="password"')
    expect(password).toContain('autocomplete="current-password"')
    expect(markup).not.toContain('name="setupToken"')
    expect(markup).not.toContain('name="confirmPassword"')

    expect(markup).toContain('aria-label="显示密码"')
    expect(markup).not.toContain('aria-label="显示确认密码"')
  })

  it('初始化模式：令牌与两次新密码，三个字段各自可显示/隐藏且保持非受控', () => {
    const markup = render('setup')

    expect(lowerTag(markup, 'username')).toContain(`value="${AUTH_USERNAME}"`)
    expect(lowerTag(markup, 'setupToken')).toContain('autocomplete="off"')
    expect(lowerTag(markup, 'password')).toContain('autocomplete="new-password"')
    expect(lowerTag(markup, 'confirmPassword')).toContain('autocomplete="new-password"')
    expect(markup.toLowerCase()).not.toContain('autocomplete="current-password"')

    // 密码类字段必须非受控：带 value 会在自动填充后的重渲染里把内容清空。
    expect(lowerTag(markup, 'setupToken')).not.toContain('value=')
    expect(lowerTag(markup, 'password')).not.toContain('value=')
    expect(lowerTag(markup, 'confirmPassword')).not.toContain('value=')

    expect(markup).toContain('aria-label="显示初始化令牌"')
    expect(markup).toContain('aria-label="显示密码"')
    expect(markup).toContain('aria-label="显示确认密码"')
    expect(markup.match(/aria-pressed="false"/g)).toHaveLength(3)
  })

  it('庆典锁定期间保持禁用，重挂载后不能再提交', () => {
    const markup = render('login', true)
    const submit = markup.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? ''

    expect(submit).toContain('disabled=""')
    expect(markup).toContain('进入中…')
  })
})
