import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PasswordInput } from '../PasswordInput'

function render(revealed: boolean) {
  return renderToStaticMarkup(
    <PasswordInput
      id="password"
      name="password"
      label="密码"
      defaultValue="secret"
      revealed={revealed}
      onRevealedChange={() => {}}
    />,
  )
}

describe('PasswordInput', () => {
  it('默认渲染为掩码输入框，右侧留出按钮空间', () => {
    const markup = render(false)
    expect(markup).toContain('type="password"')
    expect(markup).toContain('pr-9')
    expect(markup).toContain('name="password"')
  })

  it('切换按钮是可访问的独立按钮，不触发表单提交', () => {
    const markup = render(false)
    expect(markup).toContain('type="button"')
    expect(markup).toContain('aria-label="显示密码"')
    expect(markup).toContain('aria-pressed="false"')
    expect(markup).toContain('aria-controls="password"')
    expect(markup).toContain('aria-hidden="true"')
  })

  it('revealed 为 true 时渲染明文并提示隐藏', () => {
    const markup = render(true)
    expect(markup).toContain('type="text"')
    expect(markup).toContain('aria-label="隐藏密码"')
    expect(markup).toContain('aria-pressed="true"')
    expect(markup).not.toContain('type="password"')
  })

  it('toggleDisabled 时切换按钮标记 aria-disabled 并呈现禁用样式，按钮仍可聚焦', () => {
    const markup = renderToStaticMarkup(
      <PasswordInput
        id="password"
        name="password"
        label="密码"
        defaultValue="secret"
        revealed={false}
        toggleDisabled
        onRevealedChange={() => {}}
      />,
    )

    expect(markup).toContain('aria-disabled="true"')
    expect(markup).toContain('opacity-50')
    expect(markup).toContain('aria-label="显示密码"')
    expect(markup).not.toMatch(/<button[^>]*\sdisabled=""/)
  })
})
