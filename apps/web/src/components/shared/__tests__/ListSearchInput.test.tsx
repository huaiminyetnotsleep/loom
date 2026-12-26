import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { ListSearchInput } from '../ListSearchInput'

interface CapturedInputProps {
  onChange?: (event: { target: { value: string } }) => void
  onCompositionStart?: () => void
  onCompositionEnd?: () => void
  onKeyDown?: unknown
}

const mocks = vi.hoisted(() => ({
  input: undefined as CapturedInputProps | undefined,
  clear: undefined as (() => void) | undefined,
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: {
    id?: string
    type?: string
    value?: string
    maxLength?: number
    placeholder?: string
    className?: string
    onChange?: CapturedInputProps['onChange']
    onCompositionStart?: CapturedInputProps['onCompositionStart']
    onCompositionEnd?: CapturedInputProps['onCompositionEnd']
  }) => {
    mocks.input = props
    return (
      <input
        id={props.id}
        type={props.type}
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        className={props.className}
        onChange={() => undefined}
      />
    )
  },
}))

vi.mock('@/components/ui/button', () => ({
  Button: (props: { children?: ReactNode; 'aria-label'?: string; onClick?: () => void }) => {
    if (props['aria-label'] === '清除搜索') mocks.clear = props.onClick
    return (
      <button type="button" aria-label={props['aria-label']}>
        {props.children}
      </button>
    )
  },
}))

function renderSearchInput(
  value = '',
  overrides: {
    onChange?: (value: string) => void
    onCompositionChange?: (composing: boolean) => void
  } = {},
) {
  mocks.input = undefined
  mocks.clear = undefined
  return renderToStaticMarkup(
    <ListSearchInput
      id="account-search"
      label="搜索账号"
      placeholder="搜索名称、登录账号、邮箱或备注"
      value={value}
      onChange={overrides.onChange ?? vi.fn()}
      onCompositionChange={overrides.onCompositionChange ?? vi.fn()}
    />,
  )
}

beforeEach(() => {
  mocks.input = undefined
  mocks.clear = undefined
})

describe('ListSearchInput', () => {
  it('lets the toolbar control the desktop minimum width so the search can shrink safely', () => {
    const markup = renderSearchInput()

    // 最小宽度放在 ListToolbar 的外层槽位（sm:min-w-36），搜索框自身在槽位内可收缩，
    // 不会以固定 min-width 溢出并压到右侧的筛选/新建按钮上。
    expect(markup).toContain('class="relative w-full min-w-0 sm:max-w-xs sm:flex-1"')
    expect(markup).not.toContain('sm:min-w-48')
  })

  it('keeps the accessible label and placeholder wired to the search input', () => {
    const markup = renderSearchInput()

    expect(markup).toContain('for="account-search"')
    expect(markup).toContain('>搜索账号</label>')
    expect(markup).toContain('id="account-search"')
    expect(markup).toContain('type="search"')
    expect(markup).toContain('placeholder="搜索名称、登录账号、邮箱或备注"')
  })

  it('shows the clear-search button only when the input has a value', () => {
    expect(renderSearchInput('')).not.toContain('aria-label="清除搜索"')
    expect(renderSearchInput('github')).toContain('aria-label="清除搜索"')
  })

  it('forwards input changes and composition boundaries, including clearing during composition', () => {
    const onChange = vi.fn<(value: string) => void>()
    const onCompositionChange = vi.fn<(composing: boolean) => void>()
    renderSearchInput('github', { onChange, onCompositionChange })

    mocks.input?.onChange?.({ target: { value: 'ni' } })
    expect(onChange).toHaveBeenLastCalledWith('ni')

    mocks.input?.onCompositionStart?.()
    expect(onCompositionChange).toHaveBeenLastCalledWith(true)
    mocks.input?.onChange?.({ target: { value: '你' } })
    expect(onChange).toHaveBeenLastCalledWith('你')
    mocks.input?.onCompositionEnd?.()
    expect(onCompositionChange).toHaveBeenLastCalledWith(false)

    // 组合期间点清除：结束组合并清空；之后再点不会重复上报组合状态。
    onCompositionChange.mockClear()
    mocks.input?.onCompositionStart?.()
    mocks.clear?.()
    expect(onChange).toHaveBeenLastCalledWith('')
    expect(onCompositionChange.mock.calls).toEqual([[true], [false]])
    mocks.clear?.()
    expect(onCompositionChange).toHaveBeenCalledTimes(2)
  })

  it('leaves Enter and other key events untouched so IME candidate confirmation is not intercepted', () => {
    renderSearchInput('ni')

    // 列表工具栏不在表单里，搜索也不监听回车；不挂 onKeyDown 即不会对回车调用
    // preventDefault，候选上屏交给浏览器与输入法处理。
    expect(mocks.input?.onKeyDown).toBeUndefined()
  })
})
