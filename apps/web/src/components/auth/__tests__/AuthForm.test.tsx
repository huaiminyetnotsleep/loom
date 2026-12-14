import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readRememberedPassword, saveRememberedPassword } from '@/lib/remembered-password'
import { AuthForm } from '../AuthForm'
import { AUTH_USERNAME } from '../auth-form'
import type { AuthFormValues } from '../auth-form'

interface MutationOptions {
  mutationFn: (values: AuthFormValues) => Promise<void>
}

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  setup: vi.fn(),
  mutation: null as MutationOptions | null,
}))

// 表单只依赖 store 的两个动作；用替身捕获「remember」是否被正确传下去。
vi.mock('@/stores/auth', () => ({
  useAuthStore: (
    selector: (state: { login: typeof mocks.login; setup: typeof mocks.setup }) => unknown,
  ) => selector({ login: mocks.login, setup: mocks.setup }),
}))

// 组件测试是 SSR：直接在渲染时截获 useMutation 的配置，再手动调用 mutationFn。
vi.mock('@tanstack/react-query', () => ({
  useMutation: (options: MutationOptions) => {
    mocks.mutation = options
    return { isPending: false, isSuccess: false, mutate: vi.fn() }
  },
}))

function createStorage(): Storage {
  const items = new Map<string, string>()
  return {
    get length() {
      return items.size
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key)
    },
    setItem: (key, value) => {
      items.set(key, String(value))
    },
  }
}

beforeEach(() => {
  // 每个用例用独立的 localStorage，避免「记住密码」状态串场。
  vi.stubGlobal('window', { localStorage: createStorage(), location: { host: 'loom.test' } })
  mocks.login.mockReset()
  mocks.setup.mockReset()
  mocks.mutation = null
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function render(
  mode: 'setup' | 'login',
  { locked = false, initialMessage }: { locked?: boolean; initialMessage?: string } = {},
) {
  return renderToStaticMarkup(
    <AuthForm
      mode={mode}
      locked={locked}
      initialMessage={initialMessage}
      onAuthSuccess={() => {}}
    />,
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

/** Radix 复选框渲染为 role="checkbox" 的按钮，状态体现在 aria-checked 上。 */
function checkboxTag(markup: string): string {
  const tag = markup.match(/<button[^>]*role="checkbox"[^>]*>/)?.[0]
  expect(tag).toBeDefined()
  return tag ?? ''
}

const HINT = '密码会保存在此浏览器的本地存储中'

const loginValues = (password: string): AuthFormValues => ({
  password,
  confirm: '',
  setupToken: '',
})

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
    // 没有保存的密码时不预填，保持非受控。
    expect(password).not.toContain('value=')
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
    const markup = render('login', { locked: true })
    const submit = markup.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? ''

    expect(submit).toContain('disabled=""')
    expect(markup).toContain('进入中…')
  })

  it('没有保存的密码时默认不勾选、不预填，也不显示本地存储提示', () => {
    const markup = render('login')

    expect(checkboxTag(markup)).toContain('aria-checked="false"')
    expect(lowerTag(markup, 'password')).not.toContain('value=')
    expect(markup).not.toContain(HINT)
    expect(markup).toContain('记住密码')
  })

  it('有保存的密码时默认勾选、回填密码并显示本地存储提示', () => {
    saveRememberedPassword('saved-pass')
    const markup = render('login')

    expect(checkboxTag(markup)).toContain('aria-checked="true"')
    expect(lowerTag(markup, 'password')).toContain('value="saved-pass"')
    expect(markup).toContain(HINT)
  })

  it('初始化模式即使本地有保存的密码也不预填、不勾选', () => {
    saveRememberedPassword('saved-pass')
    const markup = render('setup')

    expect(checkboxTag(markup)).toContain('aria-checked="false"')
    expect(lowerTag(markup, 'password')).not.toContain('value=')
    expect(markup).not.toContain(HINT)
  })

  it('展示自动登录失败后传入的初始提示', () => {
    expect(render('login', { initialMessage: '自动登录失败，请手动登录' })).toContain(
      '自动登录失败，请手动登录',
    )
  })

  it('提交时把「记住密码」的勾选状态传给 login', async () => {
    saveRememberedPassword('saved-pass')
    render('login')

    await mocks.mutation?.mutationFn(loginValues('saved-pass'))

    expect(mocks.login).toHaveBeenCalledWith('saved-pass', true)
  })

  it('未勾选时提交传 false，由 store 负责清除保存值', async () => {
    render('login')

    await mocks.mutation?.mutationFn(loginValues('input-pass'))

    expect(mocks.login).toHaveBeenCalledWith('input-pass', false)
    // 表单本身不写存储，保存/清除只发生在 store 里。
    expect(readRememberedPassword()).toBeNull()
  })

  it('初始化模式同样把记住状态传给 setup', async () => {
    render('setup')

    await mocks.mutation?.mutationFn({
      password: 'new-pass',
      confirm: 'new-pass',
      setupToken: 'setup-token',
    })

    expect(mocks.setup).toHaveBeenCalledWith('setup-token', 'new-pass', false)
  })
})
