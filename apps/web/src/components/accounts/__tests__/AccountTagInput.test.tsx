import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AccountTagInput } from '../AccountTagInput'

function renderTagInput(overrides: Partial<Parameters<typeof AccountTagInput>[0]> = {}): string {
  return renderToStaticMarkup(
    <AccountTagInput
      tags={[]}
      tagInput=""
      error={null}
      inputRef={null}
      suggestions={[{ name: 'work' }, { name: '代码托管' }]}
      queryError={false}
      onRetry={vi.fn()}
      onChange={vi.fn()}
      onTagsChange={vi.fn()}
      onTagInputChange={vi.fn()}
      onErrorChange={vi.fn()}
      {...overrides}
    />,
  )
}

describe('AccountTagInput structure', () => {
  it('uses account-specific ids so label, help and error stay wired', () => {
    const markup = renderTagInput()

    expect(markup).toContain('id="account-form-tags"')
    expect(markup).toContain('for="account-form-tags"')
    expect(markup).toContain('id="account-form-tags-help"')
    expect(markup).toContain('aria-describedby="account-form-tags-help account-form-tags-error"')
    // 候选与规范化只来自账号；不得出现域名表单的 id。
    expect(markup).not.toContain('domain-form-tags')
    expect(markup).toContain('最多 10 个标签')
  })

  it('renders selected tags as chips with remove buttons', () => {
    const markup = renderTagInput({ tags: ['work', '代码托管'] })

    expect(markup).toContain('移除标签 work')
    expect(markup).toContain('移除标签 代码托管')
    expect(markup).toContain('添加标签…')
  })

  it('invites the first tag with the empty placeholder', () => {
    expect(renderTagInput()).toContain('输入标签，回车确认')
  })

  it('shows a tag error next to the input with role alert', () => {
    const markup = renderTagInput({ error: '标签最多 20 个字符' })

    expect(markup).toContain('id="account-form-tags-error"')
    expect(markup).toContain('role="alert"')
    expect(markup).toContain('标签最多 20 个字符')
  })
})

describe('AccountTagInput suggestions', () => {
  it('suggests only account tags that match the input and are not selected yet', () => {
    const empty = renderTagInput({ tags: [], tagInput: '' })
    expect(empty).toContain('>work</button>')
    expect(empty).toContain('>代码托管</button>')

    const selected = renderTagInput({ tags: ['work'] })
    expect(selected).toContain('>代码托管</button>')
    expect(selected).not.toContain('>work</button>')

    const filtered = renderTagInput({ tagInput: '代' })
    expect(filtered).toContain('>代码托管</button>')
    expect(filtered).not.toContain('>work</button>')
  })

  it('offers a retry and hides suggestions while the candidates query fails', () => {
    const markup = renderTagInput({ queryError: true })

    expect(markup).toContain('已有标签加载失败')
    expect(markup).toContain('重试')
    expect(markup).not.toContain('aria-label="已有标签建议"')
  })
})
